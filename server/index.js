import express from 'express';
import cors from 'cors';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import {
  loadDb,
  saveDb,
  hashContent,
  findDuplicate,
  detectMultiGroupSeeding
} from './store.js';
import { runKeywordFilter } from './classifier.js';
import { sendTelegramLeadAlert, sendTelegramTest } from './telegram.js';
import { extractContacts, buildOutreachTemplates, buildPostNavigation } from './contact.js';
import {
  getScannerStatus,
  openFacebookLogin,
  scanFacebook,
  scanFacebookMulti,
  findFacebookGroups,
  openPostInBrowser,
  closeBrowser,
  logoutFacebook
} from './fbScanner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3456);

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR));

async function processSinglePost(db, rawPost, { skipTelegram = false, dropRejected = true } = {}) {
  const content = String(rawPost.content || '').trim();
  const postId = rawPost.postId ? String(rawPost.postId).trim() : '';
  const authorName = String(rawPost.authorName || 'Ẩn danh').trim();
  const authorUrl = String(rawPost.authorUrl || '').trim();
  const groupName = String(rawPost.groupName || 'Facebook Group').trim();
  const groupUrl = String(rawPost.groupUrl || '').trim();
  const postUrl = String(rawPost.postUrl || '').trim();
  const isExactUrl = Boolean(rawPost.isExactUrl);
  const contentHash = hashContent(content);
  const contacts = extractContacts(content, authorUrl);

  const duplicate = findDuplicate(db, postId, contentHash);
  if (duplicate) {
    return { status: 'duplicate', lead: duplicate };
  }

  db.stats.totalScanned += 1;

  const seedingWarning = detectMultiGroupSeeding(db, authorName, contentHash);
  const filterRes = runKeywordFilter(content, db.settings, { authorType: rawPost.authorType || '' });

  const record = {
    id: crypto.randomUUID(),
    postId: postId || `gen-${contentHash}`,
    contentHash,
    authorName,
    authorUrl,
    groupName,
    groupUrl,
    postUrl,
    isExactUrl,
    postTimestamp: rawPost.postTimestamp || null,
    postTimeText: String(rawPost.postTimeText || '').trim(),
    content,
    contacts,
    seedingWarning,
    ingestedAt: new Date().toISOString(),
    contactStatus: 'new',
    contactNote: '',
    lastContactedAt: null,
    layer1: filterRes,
    projectType: filterRes.projectType || 'Dự án Website',
    qualified: filterRes.passed,
    rejectedAt: filterRes.passed ? null : 'layer1',
    telegramSent: false
  };

  if (!filterRes.passed) {
    db.stats.rejectedLayer1 += 1;
    if (!dropRejected) {
      db.leads.unshift(record);
    }
    return { status: 'rejected', lead: record };
  }

  db.stats.qualifiedLeads += 1;
  if (!skipTelegram) {
    const tg = await sendTelegramLeadAlert(
      {
        ...record,
        ai: {
          confidence: 100,
          projectType: record.projectType,
          budgetHint: 'Xem trong bài',
          urgency: 'Mới',
          requirementsSummary: content.slice(0, 180),
          suggestedReply: ''
        }
      },
      db.settings
    );
    record.telegramSent = tg.sent;
    if (tg.sent) db.stats.telegramSent += 1;
  }

  db.leads.unshift(record);
  if (db.leads.length > 500) {
    db.leads = db.leads.slice(0, 500);
  }

  return { status: 'qualified', lead: record };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'fb-lead-hunter', time: new Date().toISOString() });
});

app.get('/api/scanner/status', async (_req, res) => {
  try {
    const status = await getScannerStatus();
    res.json({ ok: true, ...status });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/scanner/login', async (_req, res) => {
  try {
    const result = await openFacebookLogin();
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/scanner/close', async (_req, res) => {
  try {
    const result = await closeBrowser();
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/scanner/logout', async (_req, res) => {
  try {
    const result = await logoutFacebook();
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/scanner/open-post', async (req, res) => {
  try {
    const { url } = req.body || {};
    const result = await openPostInBrowser(url);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/scanner/find-groups', async (req, res) => {
  try {
    const { query = 'freelancer thiết kế website' } = req.body || {};
    const result = await findFacebookGroups({ query, maxGroups: 15 });
    if (!result.ok) {
      return res.status(result.needsLogin ? 401 : 400).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/scanner/scan', async (req, res) => {
  try {
    const {
      mode = 'search',
      query = 'cần làm web',
      queries = [],
      groupUrl = '',
      maxPosts = 30,
      filters = {}
    } = req.body || {};

    const safeMax = Math.max(10, Math.min(60, Number(maxPosts) || 30));
    let scanRes;
    const results = [];

    const ingestBatchImmediate = async (batchPosts) => {
      const db = loadDb();
      for (const post of batchPosts) {
        if (!post || !post.content) continue;
        const outcome = await processSinglePost(db, post, { skipTelegram: false, dropRejected: false });
        results.push(outcome);
      }
      saveDb(db);
    };

    if (mode === 'search' && Array.isArray(queries) && queries.length > 1) {
      scanRes = await scanFacebookMulti({
        queries,
        maxPosts: safeMax,
        filters,
        concurrency: 3,
        onTabComplete: ingestBatchImmediate
      });
    } else {
      const singleQuery = Array.isArray(queries) && queries.length === 1 ? queries[0] : query;
      scanRes = await scanFacebook({
        mode,
        query: singleQuery,
        groupUrl,
        maxPosts: safeMax,
        filters
      });
    }

    if (!scanRes.ok) {
      return res.status(scanRes.needsLogin ? 401 : 400).json(scanRes);
    }

    if (!scanRes.streamed) {
      await ingestBatchImmediate(scanRes.posts);
    }

    const qualified = results.filter((r) => r.status === 'qualified').length;
    const duplicates = results.filter((r) => r.status === 'duplicate').length;
    const droppedJunk = results.filter((r) => r.status === 'rejected').length;
    const newCount = Math.max(0, results.length - duplicates);

    res.json({
      ok: true,
      scanned: scanRes.posts.length,
      newCount,
      duplicates,
      droppedJunk,
      qualified,
      targetUrl: scanRes.targetUrl
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

async function executeSavedGroupsScan({ groupKeyword = '', scrollRounds = 4, filters = {} } = {}) {
  const db = loadDb();
  const groups = (db.settings.targetGroups || []).filter((g) => g && g.url && !g.url.includes('example'));
  if (!groups.length) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Chưa có Group nào trong danh sách. Hãy dán link các Group bạn đã tham gia rồi bấm Lưu Group.'
    };
  }

  const rounds = Math.max(1, Math.min(12, Number(scrollRounds) || 4));
  const maxPosts = rounds >= 12 ? 40 : rounds >= 8 ? 30 : 20;
  let totalScanned = 0;
  let totalQualified = 0;
  let totalDuplicates = 0;
  let totalDroppedJunk = 0;

  for (const grp of groups) {
    const scanRes = await scanFacebook({
      mode: 'group',
      groupUrl: grp.url,
      query: groupKeyword,
      maxPosts,
      filters
    });

    if (!scanRes.ok) {
      if (scanRes.needsLogin) {
        return { ...scanRes, statusCode: 401 };
      }
      continue;
    }

    totalScanned += scanRes.posts.length;
    for (const post of scanRes.posts) {
      if (!post || !post.content) continue;
      if (grp.name && (!post.groupName || post.groupName === 'Facebook Group')) {
        post.groupName = grp.name;
      }
      const outcome = await processSinglePost(db, post, { skipTelegram: false, dropRejected: false });
      if (outcome.status === 'qualified') totalQualified += 1;
      else if (outcome.status === 'duplicate') totalDuplicates += 1;
      else if (outcome.status === 'rejected') totalDroppedJunk += 1;
    }
    saveDb(db);
  }

  return {
    ok: true,
    groupsScanned: groups.length,
    scanned: totalScanned,
    qualified: totalQualified,
    duplicates: totalDuplicates,
    droppedJunk: totalDroppedJunk
  };
}

app.post('/api/scanner/scan-groups', async (req, res) => {
  try {
    const result = await executeSavedGroupsScan({
      groupKeyword: req.body?.groupKeyword ?? '',
      scrollRounds: req.body?.scrollRounds ?? 4,
      filters: req.body?.filters || {}
    });
    if (!result.ok) {
      return res.status(result.statusCode || 400).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Phương án C: Tự động quét định kỳ (Auto-Monitor)
let monitorTimer = null;
const monitorState = {
  nextRunAt: null,
  lastRunAt: null,
  lastSummary: ''
};

function setupAutoMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  const db = loadDb();
  const cfg = db.settings.autoMonitor || { enabled: false, intervalMinutes: 15, groupKeyword: 'làm web' };
  if (!cfg.enabled) {
    monitorState.nextRunAt = null;
    return;
  }

  const intervalMs = Math.max(5, Math.min(120, Number(cfg.intervalMinutes) || 15)) * 60 * 1000;
  monitorState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();

  monitorTimer = setInterval(async () => {
    monitorState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    try {
      const latestDb = loadDb();
      const latestCfg = latestDb.settings.autoMonitor || cfg;
      if (!latestCfg.enabled) return;
      const res = await executeSavedGroupsScan({
        groupKeyword: latestCfg.groupKeyword || '',
        scrollRounds: 3
      });
      monitorState.lastRunAt = new Date().toISOString();
      monitorState.lastSummary = res.ok
        ? `Quét ${res.groupsScanned} Group → ${res.qualified} khách mới`
        : res.error || 'Chưa quét được';
    } catch (err) {
      monitorState.lastRunAt = new Date().toISOString();
      monitorState.lastSummary = `Tạm bỏ qua: ${err.message}`;
    }
  }, intervalMs);
}

app.get('/api/monitor/status', (_req, res) => {
  const db = loadDb();
  res.json({
    ok: true,
    config: db.settings.autoMonitor || { enabled: false, intervalMinutes: 15, groupKeyword: 'làm web' },
    state: monitorState
  });
});

app.put('/api/monitor/config', (req, res) => {
  const db = loadDb();
  const incoming = req.body || {};
  db.settings.autoMonitor = {
    enabled: Boolean(incoming.enabled),
    intervalMinutes: Math.max(5, Math.min(120, Number(incoming.intervalMinutes) || 15)),
    groupKeyword: String(incoming.groupKeyword ?? '').trim()
  };
  saveDb(db);
  setupAutoMonitor();
  res.json({
    ok: true,
    config: db.settings.autoMonitor,
    state: monitorState
  });
});

setupAutoMonitor();

app.get('/api/leads', (req, res) => {
  const db = loadDb();
  const { status = 'all', q = '' } = req.query;
  const keyword = String(q).toLowerCase().trim();

  let items = db.leads.map((l) => {
    const contacts = l.contacts || extractContacts(l.content, l.authorUrl || '');
    return {
      ...l,
      contacts,
      goToPost: buildPostNavigation(l),
      contactStatus: l.contactStatus || 'new',
      contactNote: l.contactNote || '',
      templates: buildOutreachTemplates(l, db.settings.outreachProfile)
    };
  });

  if (status === 'all') {
    items = items.filter((l) => l.qualified);
  } else if (status === 'uncontacted') {
    items = items.filter((l) => l.qualified && (l.contactStatus || 'new') === 'new');
  } else if (status === 'contacted') {
    items = items.filter((l) => l.qualified && ['commented', 'messaged', 'discussing'].includes(l.contactStatus));
  } else if (status === 'won') {
    items = items.filter((l) => l.qualified && l.contactStatus === 'won');
  } else if (status === 'rejected') {
    items = items.filter((l) => !l.qualified);
  }

  if (keyword) {
    items = items.filter((l) => {
      const hay = `${l.authorName} ${l.groupName} ${l.content} ${l.projectType || ''} ${l.layer1?.reason || ''}`.toLowerCase();
      return hay.includes(keyword);
    });
  }

  const qualifiedList = db.leads.filter((l) => l.qualified);
  res.json({
    leads: items,
    counts: {
      all: qualifiedList.length,
      uncontacted: qualifiedList.filter((l) => (l.contactStatus || 'new') === 'new').length,
      contacted: qualifiedList.filter((l) => ['commented', 'messaged', 'discussing'].includes(l.contactStatus)).length,
      won: qualifiedList.filter((l) => l.contactStatus === 'won').length,
      rejected: db.leads.filter((l) => !l.qualified).length
    },
    stats: db.stats,
    engineMode: 'Lọc từ khóa trực tiếp (Không LLM)'
  });
});

const STATUS_VI = {
  new: 'Chưa liên hệ',
  commented: 'Đã comment',
  messaged: 'Đã nhắn tin',
  discussing: 'Đang trao đổi',
  won: 'Đã chốt',
  ignored: 'Bỏ qua'
};

app.get('/api/leads/export', (req, res) => {
  const db = loadDb();
  const { status = 'all', q = '' } = req.query;
  const keyword = String(q).toLowerCase().trim();

  let items = db.leads.map((l) => {
    const contacts = l.contacts || extractContacts(l.content, l.authorUrl || '');
    return {
      ...l,
      contacts,
      goToPost: buildPostNavigation(l)
    };
  });

  if (status === 'all') {
    items = items.filter((l) => l.qualified);
  } else if (status === 'uncontacted') {
    items = items.filter((l) => l.qualified && (l.contactStatus || 'new') === 'new');
  } else if (status === 'contacted') {
    items = items.filter((l) => l.qualified && ['commented', 'messaged', 'discussing'].includes(l.contactStatus));
  } else if (status === 'won') {
    items = items.filter((l) => l.qualified && l.contactStatus === 'won');
  } else if (status === 'rejected') {
    items = items.filter((l) => !l.qualified);
  }

  if (keyword) {
    items = items.filter((l) => {
      const hay = `${l.authorName} ${l.groupName} ${l.content} ${l.projectType || ''} ${l.layer1?.reason || ''}`.toLowerCase();
      return hay.includes(keyword);
    });
  }

  const rows = items.map((l, idx) => ({
    STT: idx + 1,
    'Thời gian đăng bài': l.postTimestamp
      ? new Date(l.postTimestamp).toLocaleString('vi-VN')
      : l.postTimeText || 'Chưa rõ',
    'Thời gian quét': l.ingestedAt ? new Date(l.ingestedAt).toLocaleString('vi-VN') : '',
    'Người đăng': l.authorName || '',
    'Nguồn / Group': l.groupName || '',
    'Loại dự án': l.projectType || 'Dự án Website',
    'Trạng thái': STATUS_VI[l.contactStatus || 'new'] || 'Chưa liên hệ',
    'SĐT / Zalo': (l.contacts?.phones || []).join(', '),
    Email: (l.contacts?.emails || []).join(', '),
    'Link Messenger': l.contacts?.messengerUrl || '',
    'Link bài viết gốc': l.goToPost?.url || l.postUrl || '',
    'Nội dung bài viết': l.content || '',
    'Ghi chú': l.contactNote || '',
    'Kết quả lọc': l.qualified ? 'Phù hợp' : `Loại: ${l.layer1?.reason || ''}`
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length
      ? rows
      : [
          {
            STT: '',
            'Thời gian quét': '',
            'Người đăng': '',
            'Nguồn / Group': '',
            'Loại dự án': '',
            'Trạng thái': '',
            'SĐT / Zalo': '',
            Email: '',
            'Link Messenger': '',
            'Link bài viết gốc': '',
            'Nội dung bài viết': 'Chưa có dữ liệu ở mục này',
            'Ghi chú': '',
            'Kết quả lọc': ''
          }
        ]
  );

  ws['!cols'] = [
    { wch: 5 },
    { wch: 18 },
    { wch: 24 },
    { wch: 26 },
    { wch: 20 },
    { wch: 15 },
    { wch: 16 },
    { wch: 22 },
    { wch: 30 },
    { wch: 42 },
    { wch: 65 },
    { wch: 25 },
    { wch: 28 }
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Khach_Hang_FB');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `jobradar-${status}-${dateStr}.xlsx`;

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

app.post('/api/ingest', async (req, res) => {
  try {
    const db = loadDb();
    const posts = Array.isArray(req.body?.posts) ? req.body.posts : [req.body];
    const skipTelegram = Boolean(req.body?.skipTelegram);

    const results = [];
    for (const post of posts) {
      if (!post || !post.content) continue;
      const outcome = await processSinglePost(db, post, { skipTelegram });
      results.push(outcome);
    }

    saveDb(db);
    res.json({
      ok: true,
      processed: results.length,
      qualified: results.filter((r) => r.status === 'qualified').length,
      duplicates: results.filter((r) => r.status === 'duplicate').length,
      results
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.patch('/api/leads/:id/feedback', (req, res) => {
  const db = loadDb();
  const lead = db.leads.find((l) => l.id === req.params.id);
  if (!lead) return res.status(404).json({ ok: false, error: 'Không tìm thấy bài viết' });

  const { feedback } = req.body || {};
  if (!['good', 'spam', null].includes(feedback)) {
    return res.status(400).json({ ok: false, error: 'Feedback không hợp lệ' });
  }
  lead.feedback = feedback;
  saveDb(db);
  res.json({ ok: true, lead });
});

app.patch('/api/leads/:id/contact', (req, res) => {
  const db = loadDb();
  const lead = db.leads.find((l) => l.id === req.params.id);
  if (!lead) return res.status(404).json({ ok: false, error: 'Không tìm thấy bài viết' });

  const allowedStatuses = ['new', 'commented', 'messaged', 'discussing', 'won', 'ignored'];
  const { contactStatus, contactNote } = req.body || {};

  if (contactStatus !== undefined) {
    if (!allowedStatuses.includes(contactStatus)) {
      return res.status(400).json({ ok: false, error: 'Trạng thái liên hệ không hợp lệ' });
    }
    lead.contactStatus = contactStatus;
    if (contactStatus !== 'new') {
      lead.lastContactedAt = new Date().toISOString();
    }
  }

  if (contactNote !== undefined) {
    lead.contactNote = String(contactNote).slice(0, 500);
  }

  saveDb(db);
  res.json({ ok: true, lead });
});

app.delete('/api/leads/:id', (req, res) => {
  const db = loadDb();
  db.leads = db.leads.filter((l) => l.id !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

app.delete('/api/leads', (_req, res) => {
  const db = loadDb();
  db.leads = [];
  db.stats = {
    totalScanned: 0,
    rejectedLayer1: 0,
    rejectedLayer2: 0,
    qualifiedLeads: 0,
    telegramSent: 0
  };
  saveDb(db);
  res.json({ ok: true });
});

app.get('/api/settings', (_req, res) => {
  const db = loadDb();
  res.json({ ok: true, settings: db.settings });
});

app.put('/api/settings', (req, res) => {
  const db = loadDb();
  const incoming = req.body || {};
  db.settings = {
    ...db.settings,
    ...incoming,
    confidenceThreshold: Math.max(10, Math.min(99, Number(incoming.confidenceThreshold ?? db.settings.confidenceThreshold) || 75))
  };
  saveDb(db);
  res.json({ ok: true, settings: db.settings });
});

app.post('/api/telegram/test', async (req, res) => {
  try {
    const db = loadDb();
    const settings = {
      ...db.settings,
      ...(req.body || {})
    };
    await sendTelegramTest(settings);
    res.json({ ok: true, message: 'Đã gửi tin nhắn thử tới Telegram thành công!' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`JobRadar đang chạy tại http://localhost:${PORT}`);
});
