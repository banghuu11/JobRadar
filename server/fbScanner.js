import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(__dirname, '..', 'data', 'fb-profile');
const RECENT_POSTS_FILTER =
  'eyJyZWNlbnRfcG9zdHM6MCI6IntcIm5hbWVcIjpcInJlY2VudF9wb3N0c1wiLFwiYXJnc1wiOlwiXCJ9In0%3D';

let context = null;
let scanning = false;
let lastStatusMessage = 'Sẵn sàng';
let lastLoggedIn = false;

function normKey(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .slice(0, 55);
}

function isRealPostUrl(url = '') {
  if (typeof url !== 'string' || !/^https?:\/\/(?:www\.|m\.)?facebook\.com\//i.test(url)) {
    return false;
  }
  return (
    /\/(?:posts|permalink|videos|reel)\/[^/?#]+/i.test(url) ||
    /[?&](?:story_fbid|multi_permalinks|fbid)=/i.test(url) ||
    /\/groups\/[^/]+\/(?:posts|permalink)\/[^/?#]+/i.test(url)
  );
}

function cleanPostUrl(url = '') {
  try {
    const u = new URL(url);
    const keepParams = ['story_fbid', 'id', 'multi_permalinks', 'fbid', 'set'];
    const next = new URL(`${u.origin}${u.pathname}`);
    for (const k of keepParams) {
      if (u.searchParams.has(k)) next.searchParams.set(k, u.searchParams.get(k));
    }
    return next.toString();
  } catch {
    return url;
  }
}

/**
 * Quét đệ quy JSON từ GraphQL / SSR <script type="application/json"> của Facebook
 * để ghép chính xác nội dung bài viết (message.text) với link bài viết thật (wwwURL / permalink_url).
 */
function indexGraphqlPayload(
  obj,
  urlMap,
  inheritedUrl = '',
  inheritedPostId = '',
  inheritedAuthorType = '',
  inheritedCreationTime = 0,
  depth = 0
) {
  if (!obj || typeof obj !== 'object' || depth > 28) return;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      indexGraphqlPayload(item, urlMap, inheritedUrl, inheritedPostId, inheritedAuthorType, inheritedCreationTime, depth + 1);
    }
    return;
  }

  let currentUrl = inheritedUrl;
  let currentPostId = inheritedPostId;
  let currentAuthorType = inheritedAuthorType;
  let currentCreationTime = inheritedCreationTime;

  const candidateUrls = [obj.wwwURL, obj.permalink_url, obj.url, obj.shareable_url];
  for (const cand of candidateUrls) {
    if (isRealPostUrl(cand)) {
      currentUrl = cleanPostUrl(cand);
      break;
    }
  }

  if (Array.isArray(obj.actors) && obj.actors[0]?.__typename) {
    currentAuthorType = obj.actors[0].__typename;
  }

  if (typeof obj.creation_time === 'number' && obj.creation_time > 1000000000) {
    currentCreationTime = obj.creation_time;
  }

  if (typeof obj.post_id === 'string' && obj.post_id.length >= 6) {
    currentPostId = `fb-${obj.post_id}`;
  } else if (typeof obj.legacy_fbid === 'string' && obj.legacy_fbid.length >= 6) {
    currentPostId = `fb-${obj.legacy_fbid}`;
  }

  const msgText =
    typeof obj.message?.text === 'string'
      ? obj.message.text
      : typeof obj.text === 'string' && obj.text.length >= 25 && currentUrl
        ? obj.text
        : '';

  if (msgText && msgText.length >= 20 && currentUrl) {
    const key = normKey(msgText);
    if (key.length >= 12 && !urlMap.has(key)) {
      urlMap.set(key, {
        postUrl: currentUrl,
        postId: currentPostId || '',
        authorType: currentAuthorType || '',
        creationTime: currentCreationTime || 0
      });
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      indexGraphqlPayload(val, urlMap, currentUrl, currentPostId, currentAuthorType, currentCreationTime, depth + 1);
    }
  }
}

async function ensureContext() {
  if (context) {
    try {
      context.pages();
      return context;
    } catch {
      context = null;
    }
  }

  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chrome',
    headless: false,
    viewport: { width: 1280, height: 860 },
    args: ['--disable-notifications', '--no-first-run', '--no-default-browser-check']
  });

  context.on('close', () => {
    context = null;
  });

  return context;
}

async function getActivePage(ctx) {
  const pages = ctx.pages().filter((p) => !p.isClosed());
  if (pages.length > 0) return pages[0];
  return ctx.newPage();
}

async function checkLoggedIn(ctx) {
  try {
    const cookies = await ctx.cookies('https://www.facebook.com');
    const hasUser = cookies.some((c) => c.name === 'c_user' && c.value);
    lastLoggedIn = hasUser;
    return hasUser;
  } catch {
    return false;
  }
}

export async function getScannerStatus() {
  const hasSavedProfile = fs.existsSync(path.join(PROFILE_DIR, 'Default'));
  let browserOpen = false;
  let loggedIn = lastLoggedIn;

  if (context) {
    try {
      context.pages();
      browserOpen = true;
      loggedIn = await checkLoggedIn(context);
    } catch {
      context = null;
      browserOpen = false;
    }
  }

  return {
    browserOpen,
    hasSavedProfile,
    loggedIn,
    scanning,
    lastStatusMessage
  };
}

export async function openFacebookLogin() {
  const ctx = await ensureContext();
  const page = await getActivePage(ctx);
  await page.bringToFront();
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const loggedIn = await checkLoggedIn(ctx);
  lastStatusMessage = loggedIn
    ? 'Đã đăng nhập Facebook — sẵn sàng quét bài thật!'
    : 'Đã mở cửa sổ Chrome — bạn đăng nhập Facebook 1 lần rồi quay lại bấm Quét ngay.';
  return { ok: true, loggedIn, message: lastStatusMessage };
}

export async function openPostInBrowser(url) {
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('Link không hợp lệ');
  }
  const ctx = await ensureContext();
  const page = await ctx.newPage();
  await page.bringToFront();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return { ok: true };
}

export async function findFacebookGroups({ query = 'freelancer thiết kế website', maxGroups = 15 }) {
  if (scanning) {
    throw new Error('Hệ thống đang bận một lượt quét khác, vui lòng đợi vài giây...');
  }

  scanning = true;
  lastStatusMessage = `Đang tìm Group Facebook cho "${query}"...`;

  try {
    const ctx = await ensureContext();
    const page = await getActivePage(ctx);

    let loggedIn = await checkLoggedIn(ctx);
    if (!loggedIn) {
      await page.bringToFront();
      await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      loggedIn = await checkLoggedIn(ctx);
      if (!loggedIn) {
        return {
          ok: false,
          needsLogin: true,
          error: 'Bạn chưa đăng nhập Facebook. Hãy bấm "Đăng nhập Facebook (1 lần)" trước.'
        };
      }
    }

    const q = (query || 'freelancer website').trim();
    const url = `https://www.facebook.com/search/groups/?q=${encodeURIComponent(q)}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(2500);

    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => window.scrollBy({ top: Math.floor(window.innerHeight * 1.1), behavior: 'smooth' }));
      await page.waitForTimeout(1500);
    }

    const groups = await page.evaluate((limit) => {
      const results = [];
      const seenUrls = new Set();

      // CHỈ tìm trong vùng kết quả chính (div[role="main"]), bỏ qua thanh thông báo / menu trên cùng
      const mainRoot = document.querySelector('div[role="main"]') || document.body;
      const cards = Array.from(
        mainRoot.querySelectorAll('div[role="article"], div[role="listitem"], div[aria-posinset]')
      );

      const processCard = (card, fallbackLink = null) => {
        if (results.length >= limit) return;
        const linkEl =
          fallbackLink ||
          Array.from(card.querySelectorAll('a[href*="/groups/"]')).find((el) => {
            const t = (el.innerText || '').trim();
            return (
              t.length >= 3 &&
              !/^(tham gia|truy cập|join|visit|xem thêm|hủy yêu cầu|xem nhóm)$/i.test(t) &&
              !/^(chưa đọc|unread|chào mừng bạn|từ giờ, bạn có thể)/i.test(t)
            );
          });

        if (!linkEl) return;
        const href = linkEl.href || '';
        const match = href.match(/https?:\/\/(?:www\.|m\.)?facebook\.com\/groups\/([^/?#]+)/i);
        if (!match) return;
        const slug = match[1];
        if (!slug || ['feed', 'discover', 'joins', 'create', 'notifications', 'search'].includes(slug.toLowerCase())) {
          return;
        }
        const cleanUrl = `https://www.facebook.com/groups/${slug}/`;
        if (seenUrls.has(cleanUrl)) return;

        const name = (linkEl.innerText || '').trim().split('\n')[0].trim();
        if (
          !name ||
          name.length < 3 ||
          /^(tham gia|truy cập|join|visit|xem thêm|hủy yêu cầu|xem nhóm)$/i.test(name) ||
          /^(chưa đọc|unread|chào mừng bạn|từ giờ, bạn có thể)/i.test(name)
        ) {
          return;
        }

        const cardText = card ? (card.innerText || '').replace(/\s+/g, ' ').trim() : '';
        const metaMatch = cardText.match(
          /((?:Công khai|Riêng tư|Public|Private)[^·]*·[^·]+(?:thành viên|members)[^·]*(?:·[^·]+(?:bài viết|posts)[^·]*)?)/i
        );

        let joined = false;
        let pending = false;
        if (card) {
          const btnEls = Array.from(card.querySelectorAll('[role="button"], button, a'));
          for (const b of btnEls) {
            const aria = (b.getAttribute('aria-label') || '').trim().toLowerCase();
            const txt = (b.innerText || '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (
              txt === 'truy cập' ||
              txt === 'đã tham gia' ||
              txt === 'xem nhóm' ||
              txt === 'visit' ||
              txt === 'joined' ||
              aria.startsWith('truy cập') ||
              aria.startsWith('đã tham gia') ||
              aria.startsWith('visit ')
            ) {
              joined = true;
              break;
            }
            if (
              txt.includes('hủy yêu cầu') ||
              txt.includes('đang chờ') ||
              txt.includes('cancel request') ||
              txt.includes('pending')
            ) {
              pending = true;
            }
          }
        }

        seenUrls.add(cleanUrl);
        results.push({
          name,
          url: cleanUrl,
          slug,
          meta: metaMatch ? metaMatch[1].trim().slice(0, 110) : '',
          joined,
          pending
        });
      };

      if (cards.length > 0) {
        for (const card of cards) {
          processCard(card);
        }
      }

      // Fallback nếu Facebook không bọc trong role="article"
      if (results.length === 0) {
        const links = Array.from(mainRoot.querySelectorAll('a[href*="/groups/"]'));
        for (const a of links) {
          const card = a.closest('div[role="article"]') || a.parentElement?.parentElement?.parentElement?.parentElement;
          processCard(card, a);
        }
      }

      return results;
    }, maxGroups);

    lastStatusMessage = `Tìm thấy ${groups.length} Group phù hợp cho "${q}".`;
    return { ok: true, groups };
  } finally {
    scanning = false;
  }
}

export async function closeBrowser() {
  if (context) {
    try {
      await context.close();
    } catch {}
    context = null;
  }
  lastStatusMessage = 'Đã đóng cửa sổ trình duyệt';
  return { ok: true };
}

export async function logoutFacebook() {
  if (scanning) {
    throw new Error('Đang trong lượt quét, vui lòng đợi quét xong rồi đăng xuất.');
  }
  await closeBrowser();
  try {
    if (fs.existsSync(PROFILE_DIR)) {
      fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
    }
  } catch (err) {
    throw new Error(`Không thể xóa thư mục phiên đăng nhập: ${err.message}`);
  }
  lastLoggedIn = false;
  lastStatusMessage = 'Đã đăng xuất và xóa sạch phiên Facebook khỏi máy.';
  return { ok: true, message: lastStatusMessage };
}

function encodeFbSearchFilters(filters = {}) {
  const obj = {};
  if (filters.recentPosts) {
    obj['recent_posts:0'] = JSON.stringify({ name: 'recent_posts', args: '' });
  }
  if (filters.datePosted) {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const d = now.getDate();
    if (filters.datePosted === 'today') {
      obj['rp_creation_time:0'] = JSON.stringify({
        name: 'creation_time',
        args: JSON.stringify({
          start_year: String(y),
          start_month: `${y}-${m}`,
          end_year: String(y),
          end_month: `${y}-${m}`,
          start_day: `${y}-${m}-${d}`,
          end_day: `${y}-${m}-${d}`
        })
      });
    } else if (filters.datePosted === 'month') {
      obj['rp_creation_time:0'] = JSON.stringify({
        name: 'creation_time',
        args: JSON.stringify({
          start_year: String(y),
          start_month: `${y}-${m}`,
          end_year: String(y),
          end_month: `${y}-${m}`,
          start_day: `${y}-${m}-1`,
          end_day: `${y}-${m}-31`
        })
      });
    } else if (/^\d{4}$/.test(filters.datePosted)) {
      const yr = filters.datePosted;
      obj['rp_creation_time:0'] = JSON.stringify({
        name: 'creation_time',
        args: JSON.stringify({
          start_year: yr,
          start_month: `${yr}-1`,
          end_year: yr,
          end_month: `${yr}-12`,
          start_day: `${yr}-1-1`,
          end_day: `${yr}-12-31`
        })
      });
    }
  }
  if (filters.postsFrom === 'Nhóm của bạn') {
    obj['rp_group:0'] = JSON.stringify({ name: 'merged_groups_you_joined', args: '' });
  } else if (filters.postsFrom === 'Nhóm và trang công khai') {
    obj['rp_author:0'] = JSON.stringify({ name: 'merged_public_posts', args: '' });
  }

  if (Object.keys(obj).length === 0) return '';
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

function buildTargetUrl({ mode, query, groupUrl, filters = {} }) {
  if (mode === 'group' && groupUrl) {
    const clean = groupUrl.trim();
    const u = new URL(clean.startsWith('http') ? clean : `https://${clean}`);
    const slugMatch = u.pathname.match(/\/groups\/([^/?#]+)/);
    let groupKeyword = String(query || '').trim();
    // Nếu có từ khóa nội bộ -> tìm thẳng bên trong Group (/groups/<slug>/search/?q=...&filters=...)
    if (slugMatch && slugMatch[1] && groupKeyword) {
      if (filters?.exactPhrase && !groupKeyword.startsWith('"') && !groupKeyword.endsWith('"')) {
        groupKeyword = `"${groupKeyword}"`;
      }
      const encodedFilters = encodeFbSearchFilters({
        recentPosts: Boolean(filters?.recentPosts),
        datePosted: filters?.datePosted || ''
      });
      const filterQuery = encodedFilters ? `&filters=${encodeURIComponent(encodedFilters)}` : '';
      return `https://www.facebook.com/groups/${slugMatch[1]}/search/?q=${encodeURIComponent(groupKeyword)}${filterQuery}`;
    }
    if (!u.searchParams.has('sorting_setting')) {
      u.searchParams.set('sorting_setting', 'CHRONOLOGICAL');
    }
    return u.toString();
  }

  let q = (query || 'cần làm web').trim();
  if (filters?.exactPhrase && q && !q.startsWith('"') && !q.endsWith('"')) {
    q = `"${q}"`;
  }
  const encodedFilters = encodeFbSearchFilters(filters);
  const filterQuery = encodedFilters ? `&filters=${encodeURIComponent(encodedFilters)}` : '';
  return `https://www.facebook.com/search/posts/?q=${encodeURIComponent(q)}${filterQuery}`;
}

/**
 * Tự động thao tác các Bộ lọc ở cột bên trái của trang Tìm kiếm Facebook:
 * - Bài viết mới đây (toggle switch)
 * - Ngày đăng (dropdown)
 * - Bài viết của (dropdown: Nhóm của bạn, Nhóm và trang công khai, Mọi người)
 */
async function applyLeftSidebarFilters(page, filters = {}) {
  const { recentPosts = false, datePosted = '', postsFrom = '' } = filters;

  if (recentPosts) {
    lastStatusMessage = 'Đang bật bộ lọc "Bài viết mới đây"...';
    try {
      const switchEl = page
        .locator('input[role="switch"][aria-label*="Bài viết mới đây"], input[role="switch"][aria-label*="Recent Posts"], input[type="checkbox"][aria-label*="Bài viết mới đây"]')
        .first();
      if (await switchEl.isVisible({ timeout: 2500 }).catch(() => false)) {
        const checked = await switchEl.isChecked().catch(() => false);
        if (!checked) {
          await switchEl.click({ force: true });
          await page.waitForTimeout(2200);
        }
      } else {
        // Fallback: click trực tiếp vào dòng chữ "Bài viết mới đây"
        const labelEl = page.getByText(/Bài viết mới đây|Recent Posts/i).first();
        if (await labelEl.isVisible({ timeout: 2000 }).catch(() => false)) {
          await labelEl.click({ force: true });
          await page.waitForTimeout(2200);
        }
      }
    } catch {}
  }

  if (datePosted) {
    lastStatusMessage = `Đang chọn bộ lọc Ngày đăng: ${datePosted}...`;
    try {
      const dateTrigger = page.getByText(/^Ngày đăng$|^Date Posted$/i).first();
      if (await dateTrigger.isVisible({ timeout: 2500 }).catch(() => false)) {
        await dateTrigger.click({ force: true });
        await page.waitForTimeout(900);
        const opt = page.getByRole('option', { name: new RegExp(datePosted, 'i') }).first();
        if (await opt.isVisible({ timeout: 1500 }).catch(() => false)) {
          await opt.click({ force: true });
        } else {
          const textOpt = page.getByText(new RegExp(`^${datePosted}$`, 'i')).first();
          if (await textOpt.isVisible({ timeout: 1500 }).catch(() => false)) {
            await textOpt.click({ force: true });
          }
        }
        await page.waitForTimeout(2000);
      }
    } catch {}
  }

  if (postsFrom) {
    lastStatusMessage = `Đang chọn bộ lọc Bài viết của: ${postsFrom}...`;
    try {
      const fromTrigger = page.getByText(/^Bài viết của$|^Posts From$/i).first();
      if (await fromTrigger.isVisible({ timeout: 2500 }).catch(() => false)) {
        await fromTrigger.click({ force: true });
        await page.waitForTimeout(900);
        const opt = page.getByRole('option', { name: new RegExp(postsFrom, 'i') }).first();
        if (await opt.isVisible({ timeout: 1500 }).catch(() => false)) {
          await opt.click({ force: true });
        } else {
          const textOpt = page.getByText(new RegExp(postsFrom, 'i')).last();
          if (await textOpt.isVisible({ timeout: 1500 }).catch(() => false)) {
            await textOpt.click({ force: true });
          }
        }
        await page.waitForTimeout(2000);
      }
    } catch {}
  }
}

async function scanSinglePage(page, { mode = 'search', query = '', groupUrl = '', maxPosts = 30, filters = {} }, onProgress) {
  const graphqlUrlMap = new Map();
  let responseHandler = null;

  try {
    responseHandler = async (res) => {
      try {
        const u = res.url();
        if (!u.includes('/api/graphql') && !u.includes('/graphql')) return;
        const text = await res.text();
        if (!text || text.length < 100) return;
        const lines = text.split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const parsed = JSON.parse(trimmed);
            indexGraphqlPayload(parsed, graphqlUrlMap);
          } catch {}
        }
      } catch {}
    };
    page.on('response', responseHandler);

    const targetUrl = buildTargetUrl({ mode, query, groupUrl, filters });
    if (onProgress) onProgress(`Đang mở ${mode === 'group' ? 'Facebook Group' : `"${query}"`}...`);

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(2800);

    const ssrJsons = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('script[type="application/json"]'))
        .map((s) => s.textContent || '')
        .filter((t) => t.includes('wwwURL') || t.includes('permalink_url'));
    });
    for (const raw of ssrJsons) {
      try {
        indexGraphqlPayload(JSON.parse(raw), graphqlUrlMap);
      } catch {}
    }

    const maxRounds = Math.max(4, Math.min(25, Math.ceil(maxPosts / 2) + 4));
    const collectedMap = new Map();
    let stagnantRounds = 0;

    const extractVisibleBatch = async () => {
      await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('div[role="button"], span[role="button"]'));
        let clicked = 0;
        for (const btn of buttons) {
          if (clicked >= 10) break;
          const txt = (btn.innerText || '').trim();
          if (/^(Xem thêm|See more)$/i.test(txt)) {
            try {
              btn.click();
              clicked++;
            } catch {}
          }
        }
      });
      await page.waitForTimeout(300);

      return page.evaluate(
        ({ scanMode, scanQuery }) => {
          const pathName = window.location.pathname;
          const groupMatch = pathName.match(/\/groups\/([^/?#]+)/);
          const defaultGroupSlug = groupMatch ? groupMatch[1] : '';
          const h1 = document.querySelector('h1');
          const pageTitle = document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*\|\s*Facebook$/, '').trim();

          const sourceName =
            scanMode === 'group'
              ? (h1 && h1.textContent.trim().length > 2 ? h1.textContent.trim() : '') || pageTitle || 'Facebook Group'
              : `Tìm FB: "${scanQuery}"`;

          const seen = new Set();
          const containers = [];

          const isComment = (el) => {
            const aria = (el.getAttribute('aria-label') || '').toLowerCase();
            return (
              aria.startsWith('bình luận') ||
              aria.startsWith('comment') ||
              aria.startsWith('phản hồi') ||
              aria.startsWith('reply')
            );
          };

          const addIfValid = (el) => {
            if (!el || seen.has(el) || isComment(el)) return;
            for (const existing of containers) {
              if (existing.contains(el) || el.contains(existing)) return;
            }
            const len = (el.innerText || '').trim().length;
            if (len < 35) return;
            seen.add(el);
            containers.push(el);
          };

          document.querySelectorAll('div[aria-posinset]').forEach(addIfValid);
          document.querySelectorAll('div[role="article"]').forEach((el) => {
            if (el.parentElement && el.parentElement.closest('div[role="article"]')) return;
            addIfValid(el);
          });
          document.querySelectorAll('div[role="feed"] > div').forEach(addIfValid);

          const extractLink = (container) => {
            const allLinks = Array.from(container.querySelectorAll('a[href]'));
            for (const a of allLinks) {
              const href = a.href || '';
              if (!href || href.startsWith('javascript:') || href.endsWith('#')) continue;
              try {
                const u = new URL(href, window.location.origin);

                const gm = u.pathname.match(/\/groups\/([^/]+)\/(posts|permalink)\/([^/?#]+)/);
                if (gm) {
                  return {
                    postUrl: `https://www.facebook.com/groups/${gm[1]}/${gm[2]}/${gm[3]}/`,
                    postId: `fb-${gm[3]}`,
                    isExactUrl: true,
                    groupSlugFound: gm[1]
                  };
                }

                const multi = u.searchParams.get('multi_permalinks');
                if (multi) {
                  const slug = defaultGroupSlug || u.pathname.match(/\/groups\/([^/]+)/)?.[1] || '';
                  return {
                    postUrl: slug
                      ? `https://www.facebook.com/groups/${slug}/posts/${multi}/`
                      : `${u.origin}${u.pathname}?multi_permalinks=${multi}`,
                    postId: `fb-${multi}`,
                    isExactUrl: true,
                    groupSlugFound: slug
                  };
                }

                const storyFbid = u.searchParams.get('story_fbid');
                if (storyFbid) {
                  const pageId = u.searchParams.get('id');
                  return {
                    postUrl: pageId
                      ? `https://www.facebook.com/permalink.php?story_fbid=${storyFbid}&id=${pageId}`
                      : `${u.origin}${u.pathname}${u.search}`,
                    postId: `fb-${storyFbid}`,
                    isExactUrl: true,
                    groupSlugFound: ''
                  };
                }

                const pfbid = u.pathname.match(/\/posts\/(pfbid[a-zA-Z0-9]+|\d+)/);
                if (pfbid) {
                  return {
                    postUrl: `${u.origin}${u.pathname}`,
                    postId: `fb-${pfbid[1]}`,
                    isExactUrl: true,
                    groupSlugFound: ''
                  };
                }
              } catch {}
            }

            return {
              postUrl: defaultGroupSlug ? `https://www.facebook.com/groups/${defaultGroupSlug}/` : '',
              postId: '',
              isExactUrl: false,
              groupSlugFound: defaultGroupSlug
            };
          };

          const posts = [];
          for (const container of containers) {
            const messageEl =
              container.querySelector('[data-ad-preview="message"]') ||
              container.querySelector('[data-ad-comet-preview="message"]') ||
              container.querySelector('[data-ad-rendering-role="story_message"]');

            let content = '';
            if (messageEl) {
              content = messageEl.innerText.trim();
            } else {
              const blocks = Array.from(container.querySelectorAll('div[dir="auto"], span[dir="auto"]'))
                .map((el) => el.innerText.trim())
                .filter(
                  (t) =>
                    t.length >= 25 &&
                    !/^(Thích|Bình luận|Chia sẻ|Like|Comment|Share|Xem thêm|See more|Gửi tin nhắn|Theo dõi|Đang mở cửa)$/i.test(t)
                );
              content = blocks.sort((a, b) => b.length - a.length)[0] || '';
            }

            content = content.replace(/\s*(Ẩn bớt|See less)$/i, '').trim();
            if (!content || content.length < 20) continue;
            if (/đang mở cửa|đã đóng cửa|\d+\s*km\s*·/i.test(content) && content.length < 180) continue;

            const authorLinkEl = container.querySelector(
              'h2 a[role="link"], h3 a[role="link"], h4 a[role="link"], strong a[role="link"]'
            );
            const authorEl = authorLinkEl || container.querySelector('h2 strong, h3 strong, h4 strong, strong');
            const authorName = authorEl ? authorEl.innerText.trim().split('\n')[0] : 'Ẩn danh';

            let authorUrl = '';
            if (authorLinkEl && authorLinkEl.href) {
              try {
                const au = new URL(authorLinkEl.href, window.location.origin);
                if (!au.pathname.includes('/groups/')) {
                  authorUrl = `${au.origin}${au.pathname}${au.searchParams.get('id') ? `?id=${au.searchParams.get('id')}` : ''}`;
                }
              } catch {}
            }

            const { postUrl, postId, isExactUrl, groupSlugFound } = extractLink(container);
            const groupUrlFound = groupSlugFound
              ? `https://www.facebook.com/groups/${groupSlugFound}/`
              : defaultGroupSlug
                ? `https://www.facebook.com/groups/${defaultGroupSlug}/`
                : '';

            // Trích thời gian đăng bài hiển thị trên DOM (VD: "9 tháng 4", "2 giờ", "5 phút", "Hôm qua")
            const timeRegex =
              /^(\d+\s*(giây|phút|giờ|ngày|tuần|tháng|năm|s|m|h|d|w|y)|vừa xong|hôm qua|just now|yesterday|\d{1,2}\s+tháng\s+\d{1,2}(?:,\s*\d{4})?(?:\s+lúc\s+\d{1,2}:\d{2})?)$/i;
            let postTimeText = '';
            const timeCandidates = Array.from(container.querySelectorAll('a[role="link"], span'));
            for (const el of timeCandidates.slice(0, 45)) {
              const t = (el.innerText || '').trim();
              if (t && t.length <= 32 && timeRegex.test(t)) {
                postTimeText = t;
                break;
              }
            }

            posts.push({
              postId,
              authorName,
              authorUrl,
              groupName: sourceName,
              groupUrl: groupUrlFound,
              postUrl,
              isExactUrl,
              postTimeText,
              content
            });
          }
          return posts;
        },
        { scanMode: mode, scanQuery: query }
      );
    };

    for (let round = 0; round < maxRounds; round++) {
      const batch = await extractVisibleBatch();
      const beforeSize = collectedMap.size;

      for (const post of batch) {
        if (collectedMap.size >= maxPosts) break;
        const key = post.postId || normKey(post.content);
        if (!key) continue;
        if (!collectedMap.has(key)) {
          collectedMap.set(key, post);
        } else if (post.isExactUrl && !collectedMap.get(key).isExactUrl) {
          collectedMap.set(key, post);
        }
      }

      if (onProgress) {
        onProgress(`"${query || 'Group'}": đã gom ${collectedMap.size}/${maxPosts} bài (cuộn ${round + 1}/${maxRounds})...`);
      }

      if (collectedMap.size >= maxPosts) break;

      if (collectedMap.size === beforeSize) {
        stagnantRounds += 1;
        if (stagnantRounds >= 3) break;
      } else {
        stagnantRounds = 0;
      }

      await page.evaluate(() => {
        window.scrollBy({ top: Math.floor(window.innerHeight * 1.25), behavior: 'smooth' });
      });
      await page.waitForTimeout(1800);
    }

    const extracted = Array.from(collectedMap.values());

    let exactMatchedCount = 0;
    for (const post of extracted) {
      if (post.isExactUrl && post.postUrl) {
        exactMatchedCount++;
        continue;
      }
      const key = normKey(post.content);
      let hit = graphqlUrlMap.get(key);
      if (!hit && key.length >= 20) {
        const prefix = key.slice(0, 28);
        for (const [k, v] of graphqlUrlMap.entries()) {
          if (k.startsWith(prefix) || prefix.startsWith(k.slice(0, 28))) {
            hit = v;
            break;
          }
        }
      }
      if (hit && hit.postUrl) {
        if (!post.isExactUrl) {
          post.postUrl = hit.postUrl;
          if (hit.postId) post.postId = hit.postId;
          post.isExactUrl = true;
          exactMatchedCount++;
        }
        if (hit.authorType) {
          post.authorType = hit.authorType;
        }
        if (hit.creationTime) {
          post.postTimestamp = new Date(hit.creationTime * 1000).toISOString();
        }
      }
    }

    return { posts: extracted, exactMatchedCount, targetUrl };
  } finally {
    if (responseHandler) {
      try {
        page.off('response', responseHandler);
      } catch {}
    }
  }
}

export async function scanFacebook({
  mode = 'search',
  query = '',
  groupUrl = '',
  maxPosts = 30,
  filters = {}
}) {
  if (scanning) {
    throw new Error('Hệ thống đang trong một lượt quét khác, vui lòng đợi vài giây...');
  }

  scanning = true;
  lastStatusMessage = 'Đang khởi chạy trình duyệt...';

  try {
    const ctx = await ensureContext();
    const page = await getActivePage(ctx);

    let loggedIn = await checkLoggedIn(ctx);
    if (!loggedIn) {
      await page.bringToFront();
      await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      loggedIn = await checkLoggedIn(ctx);
      if (!loggedIn) {
        lastStatusMessage = 'Chưa đăng nhập Facebook — hãy đăng nhập trên cửa sổ Chrome vừa mở.';
        return {
          ok: false,
          needsLogin: true,
          error: 'Bạn chưa đăng nhập Facebook. Hãy đăng nhập 1 lần trên cửa sổ Chrome vừa mở, rồi bấm Quét lại.'
        };
      }
    }

    const res = await scanSinglePage(
      page,
      { mode, query, groupUrl, maxPosts, filters },
      (msg) => {
        lastStatusMessage = msg;
      }
    );

    lastStatusMessage = `Đã quét xong ${res.posts.length} bài thật (bắt được ${res.exactMatchedCount} link bài viết gốc).`;
    return {
      ok: true,
      posts: res.posts,
      exactMatchedCount: res.exactMatchedCount,
      targetUrl: res.targetUrl
    };
  } finally {
    scanning = false;
  }
}

/**
 * Quét song song nhiều từ khóa — mỗi từ khóa mở 1 tab riêng trong Chrome (tối đa 3 tab cùng lúc)
 */
export async function scanFacebookMulti({
  queries = [],
  maxPosts = 25,
  filters = {},
  concurrency = 3,
  onTabComplete = null
}) {
  const cleanQueries = Array.from(new Set(queries.map((q) => String(q || '').trim()).filter(Boolean)));
  if (!cleanQueries.length) {
    throw new Error('Vui lòng chọn ít nhất 1 từ khóa để quét.');
  }
  if (cleanQueries.length === 1) {
    const singleRes = await scanFacebook({ mode: 'search', query: cleanQueries[0], maxPosts, filters });
    if (singleRes.ok && onTabComplete) {
      await onTabComplete(singleRes.posts, cleanQueries[0]);
    }
    return singleRes;
  }
  if (scanning) {
    throw new Error('Hệ thống đang trong một lượt quét khác, vui lòng đợi vài giây...');
  }

  scanning = true;
  lastStatusMessage = `Đang mở ${Math.min(concurrency, cleanQueries.length)} tab song song cho ${cleanQueries.length} từ khóa...`;

  try {
    const ctx = await ensureContext();
    const mainPage = await getActivePage(ctx);

    let loggedIn = await checkLoggedIn(ctx);
    if (!loggedIn) {
      await mainPage.bringToFront();
      await mainPage.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      loggedIn = await checkLoggedIn(ctx);
      if (!loggedIn) {
        return {
          ok: false,
          needsLogin: true,
          error: 'Bạn chưa đăng nhập Facebook. Hãy đăng nhập 1 lần trên cửa sổ Chrome vừa mở, rồi bấm Quét lại.'
        };
      }
    }

    const mergedMap = new Map();
    let totalExact = 0;
    let doneCount = 0;

    // Chia batch song song (tối đa 3 tab cùng lúc) — tab nào xong đẩy kết quả ngay lập tức!
    for (let i = 0; i < cleanQueries.length; i += concurrency) {
      const batch = cleanQueries.slice(i, i + concurrency);
      lastStatusMessage = `Đang quét song song ${batch.length} tab (${doneCount}/${cleanQueries.length} xong): ${batch.map((q) => `"${q}"`).join(', ')}...`;

      await Promise.all(
        batch.map(async (q) => {
          const tab = await ctx.newPage();
          try {
            const r = await scanSinglePage(tab, { mode: 'search', query: q, maxPosts, filters }, () => {});
            totalExact += r.exactMatchedCount || 0;
            const freshTabPosts = [];
            for (const post of r.posts || []) {
              const key = post.postId || normKey(post.content);
              if (!key) continue;
              if (!mergedMap.has(key)) {
                mergedMap.set(key, post);
                freshTabPosts.push(post);
              } else if (post.isExactUrl && !mergedMap.get(key).isExactUrl) {
                mergedMap.set(key, post);
                freshTabPosts.push(post);
              }
            }
            doneCount += 1;
            if (onTabComplete && freshTabPosts.length > 0) {
              await onTabComplete(freshTabPosts, q);
            }
            lastStatusMessage = `Xong tab "${q}" (${doneCount}/${cleanQueries.length} tab) — đã trả về ${mergedMap.size} bài thật...`;
          } catch {
            doneCount += 1;
          } finally {
            try {
              await tab.close();
            } catch {}
          }
        })
      );
    }

    const posts = Array.from(mergedMap.values());
    lastStatusMessage = `Hoàn tất quét song song ${cleanQueries.length} từ khóa: thu được ${posts.length} bài thật!`;
    return {
      ok: true,
      posts,
      exactMatchedCount: totalExact,
      queriesScanned: cleanQueries.length,
      streamed: Boolean(onTabComplete)
    };
  } finally {
    scanning = false;
  }
}
