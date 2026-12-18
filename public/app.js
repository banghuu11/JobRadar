const state = {
  status: 'all',
  q: '',
  leads: [],
  settings: null,
  activeModalLead: null,
  activeTemplate: 'comment',
  scanMode: 'group',
  isScanning: false
};

const CONTACT_LABELS = {
  new: 'Chưa liên hệ',
  commented: 'Đã comment',
  messaged: 'Đã nhắn tin',
  discussing: 'Đang trao đổi',
  won: 'Đã chốt',
  ignored: 'Bỏ qua'
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function showToast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3000);
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Lỗi kết nối máy chủ');
  return data;
}

function renderLeadCard(lead) {
  const isRejected = !lead.qualified;
  const projectType = lead.projectType || lead.ai?.projectType || 'Dự án Website';
  const matchedKeywords = lead.layer1?.matchedWhitelist || [];

  const typeBadge = isRejected
    ? `<span class="badge badge-red">Đã loại bỏ</span>`
    : `<span class="badge badge-green">${escapeHtml(projectType)}</span>`;
  const kwBadge = !isRejected && matchedKeywords.length
    ? `<span class="badge">Khớp: ${escapeHtml(matchedKeywords.slice(0, 2).join(', '))}</span>`
    : '';
  const seedingBadge = lead.seedingWarning
    ? `<span class="badge badge-amber">Đăng lặp nhiều nơi</span>`
    : '';
  const tgBadge = lead.telegramSent
    ? `<span class="badge badge-green">Đã báo Telegram</span>`
    : '';

  const rejectedReasonHtml = isRejected && lead.layer1?.reason
    ? `<div class="lead-reason" style="color:var(--red);"><strong>Lý do loại:</strong> ${escapeHtml(lead.layer1.reason)}</div>`
    : '';

  const contacts = lead.contacts || {};
  const contactChips = [];
  if (contacts.zaloLinks?.length) {
    contacts.zaloLinks.forEach((z) => {
      contactChips.push(
        `<a href="${escapeHtml(z.url)}" target="_blank" rel="noopener noreferrer" class="contact-chip">Zalo: ${escapeHtml(z.phone)}</a>`
      );
    });
  }
  if (contacts.messengerUrl) {
    contactChips.push(
      `<a href="${escapeHtml(contacts.messengerUrl)}" target="_blank" rel="noopener noreferrer" class="contact-chip">Nhắn Messenger</a>`
    );
  }
  if (contacts.emails?.length) {
    contacts.emails.forEach((email) => {
      contactChips.push(
        `<a href="mailto:${escapeHtml(email)}" class="contact-chip">Email: ${escapeHtml(email)}</a>`
      );
    });
  }
  const contactStripHtml = contactChips.length
    ? `<div class="contact-strip">${contactChips.join('')}</div>`
    : '';

  const cStatus = lead.contactStatus || 'new';
  const statusOptions = Object.entries(CONTACT_LABELS)
    .map(([val, label]) => `<option value="${val}" ${val === cStatus ? 'selected' : ''}>${label}</option>`)
    .join('');

  const postTimeDisplay = lead.postTimestamp
    ? `Đăng lúc ${formatTime(lead.postTimestamp)}`
    : lead.postTimeText
      ? `Đăng: ${lead.postTimeText}`
      : `Quét lúc ${formatTime(lead.ingestedAt)}`;

  return `
    <article class="lead-card ${isRejected ? '' : 'is-qualified'}" data-id="${lead.id}">
      <div class="lead-header">
        <div class="lead-meta">
          <div class="lead-author">${escapeHtml(lead.authorName)}</div>
          <div class="lead-sub">${escapeHtml(lead.groupName)} · ${escapeHtml(postTimeDisplay)}</div>
        </div>
        <div class="badges">
          ${typeBadge}
          ${kwBadge}
          ${seedingBadge}
          ${tgBadge}
        </div>
      </div>

      <p class="lead-content">${escapeHtml(lead.content)}</p>

      ${rejectedReasonHtml}

      ${contactStripHtml}

      ${lead.contactNote ? `<div class="lead-reason"><strong>Ghi chú:</strong> ${escapeHtml(lead.contactNote)}</div>` : ''}

      <div class="lead-footer">
        <div class="footer-left">
          ${
            lead.goToPost?.url
              ? `<button class="btn btn-primary btn-sm" data-action="go-post" data-url="${escapeHtml(lead.goToPost.url)}" title="${lead.goToPost.mode === 'exact' ? 'Mở thẳng bài viết gốc trên Chrome đã đăng nhập Facebook' : 'Mở tìm kiếm đúng đoạn bài viết này trên Facebook'}">${escapeHtml(lead.goToPost.label || 'Đi đến bài viết ↗')}</button>`
              : ''
          }
          <button class="btn btn-secondary btn-sm" data-action="outreach">Liên hệ nhanh</button>
          <select class="status-select status-${cStatus}" data-action="status-change" aria-label="Trạng thái liên hệ">
            ${statusOptions}
          </select>
        </div>

        <div class="footer-right">
          <button class="btn btn-ghost btn-sm danger" data-action="delete">Xóa</button>
        </div>
      </div>
    </article>
  `;
}

async function fetchLeads() {
  const params = new URLSearchParams({ status: state.status, q: state.q });
  const data = await api(`/api/leads?${params}`);
  state.leads = data.leads;

  $('#engineBadge').textContent = `Bộ lọc: ${data.engineMode}`;
  $('#statScanned').textContent = data.stats.totalScanned;
  $('#statQualified').textContent = data.stats.qualifiedLeads;
  const totalRejected = data.stats.rejectedLayer1 + data.stats.rejectedLayer2;
  $('#statRejected').textContent = totalRejected;
  $('#statTelegram').textContent = data.stats.telegramSent;

  // Cập nhật số lượng trên các nút lọc
  const counts = data.counts || {};
  const pillAll = document.querySelector('.filter-pills .pill[data-status="all"]');
  const pillUncontacted = document.querySelector('.filter-pills .pill[data-status="uncontacted"]');
  const pillContacted = document.querySelector('.filter-pills .pill[data-status="contacted"]');
  const pillWon = document.querySelector('.filter-pills .pill[data-status="won"]');
  const pillRejected = document.querySelector('.filter-pills .pill[data-status="rejected"]');
  if (pillAll) pillAll.textContent = `Bài phù hợp (${counts.all ?? 0})`;
  if (pillUncontacted) pillUncontacted.textContent = `Chưa liên hệ (${counts.uncontacted ?? 0})`;
  if (pillContacted) pillContacted.textContent = `Đã liên hệ (${counts.contacted ?? 0})`;
  if (pillWon) pillWon.textContent = `Đã chốt (${counts.won ?? 0})`;
  if (pillRejected) pillRejected.textContent = `Đã loại bỏ (${counts.rejected ?? 0})`;

  const list = $('#leadsList');
  if (!data.leads.length) {
    list.innerHTML = `
      <div class="empty-state">
        <h3>Chưa có bài viết nào ở mục này</h3>
        <p>Nhập từ khóa hoặc chọn Group ở khung phía trên rồi bấm <strong>Quét bài thật ngay</strong>.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = data.leads.map(renderLeadCard).join('');
}

async function loadSettings() {
  const { settings } = await api('/api/settings');
  state.settings = settings;
  $('#setTelegramEnabled').checked = Boolean(settings.telegramEnabled);
  $('#setTelegramToken').value = settings.telegramBotToken || '';
  $('#setTelegramChatId').value = settings.telegramChatId || '';
  $('#setWhitelist').value = (settings.whitelistKeywords || []).join(', ');
  $('#setBlacklist').value = (settings.blacklistKeywords || []).join(', ');
  const profile = settings.outreachProfile || {};
  $('#setSenderName').value = profile.senderName || '';
  $('#setSenderZalo').value = profile.zaloPhone || '';
  $('#setPortfolioUrl').value = profile.portfolioUrl || '';
  $('#setBioNote').value = profile.bioNote || '';
}

function splitKeywords(str) {
  return str
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Event bindings
$$('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.nav-tab').forEach((b) => b.classList.remove('active'));
    $$('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`#tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab === 'settings') loadSettings();
  });
});

$$('.filter-pills .pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.filter-pills .pill').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.status = btn.dataset.status || 'all';
    fetchLeads();
  });
});

let searchTimer;
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value;
    fetchLeads();
  }, 200);
});

// Direct Facebook Scanner Controls (No Extension needed)
function setLiveMsg(text, type = '') {
  const el = $('#scannerLiveMsg');
  if (!text) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = text;
  el.className = `scanner-live-msg ${type}`;
}

async function refreshScannerStatus() {
  try {
    const s = await api('/api/scanner/status');
    const dot = $('#fbStatusDot');
    const navDot = $('#fbNavDot');
    const txt = $('#fbStatusText');
    const closeBtn = $('#btnFbClose');
    const logoutBtn = $('#btnFbLogout');

    dot.className = 'status-dot';
    if (navDot) navDot.className = 'status-dot nav-status-dot';
    if (s.scanning) {
      dot.classList.add('busy');
      if (navDot) navDot.classList.add('busy');
      txt.textContent = s.lastStatusMessage || 'Đang quét Facebook...';
      setLiveMsg(s.lastStatusMessage || 'Đang quét bài viết thật từ Facebook...');
    } else if (s.loggedIn) {
      dot.classList.add('online');
      if (navDot) navDot.classList.add('online');
      txt.textContent = 'Facebook: Đã đăng nhập — sẵn sàng quét bài thật';
    } else if (s.hasSavedProfile) {
      dot.classList.add('online');
      if (navDot) navDot.classList.add('online');
      txt.textContent = 'Facebook: Đã lưu phiên đăng nhập — sẵn sàng quét bài thật';
    } else {
      txt.textContent = 'Facebook: Chưa kết nối — bấm "Đăng nhập Facebook (1 lần)" bên dưới';
    }

    closeBtn.classList.toggle('hidden', !s.browserOpen);
    if (logoutBtn) logoutBtn.classList.toggle('hidden', !(s.loggedIn || s.hasSavedProfile));
  } catch {}
}

function getSelectedKeywords() {
  const selected = $$('#scanChips .chip-btn.active').map((el) => el.dataset.q).filter(Boolean);
  const typed = state.scanMode === 'search' ? $('#scanInput').value.trim() : '';
  if (typed && !selected.includes(typed)) {
    selected.unshift(typed);
  }
  return selected;
}

function updateScanButtonLabel() {
  if (state.isScanning) return;
  const btn = $('#btnScanNow');
  if (state.scanMode === 'search') {
    const count = getSelectedKeywords().length;
    btn.textContent = count > 1 ? `Quét ${count} từ khóa (song song)` : 'Quét bài thật ngay';
  } else {
    btn.textContent = 'Quét bài thật ngay';
  }
}

$$('[data-scan-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('[data-scan-mode]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.scanMode = btn.dataset.scanMode;
    const input = $('#scanInput');
    const chips = $('#scanChips');
    const groupBox = $('#groupListBox');
    const searchFiltersBox = $('#searchFiltersBox');
    const addBtn = $('#btnAddGroup');
    const addKwBtn = $('#btnAddKeyword');
    if (state.scanMode === 'group') {
      input.value = '';
      input.placeholder = 'Dán link Facebook Group bạn đã tham gia (VD: https://www.facebook.com/groups/...)...';
      chips.classList.add('hidden');
      searchFiltersBox.classList.add('hidden');
      groupBox.classList.remove('hidden');
      addBtn.classList.remove('hidden');
      addKwBtn.classList.add('hidden');
    } else {
      input.value = '';
      input.placeholder = 'Nhập thêm từ khóa mới rồi bấm "+ Thêm từ khóa", hoặc bấm chọn nhiều từ bên dưới...';
      chips.classList.remove('hidden');
      searchFiltersBox.classList.remove('hidden');
      groupBox.classList.add('hidden');
      addBtn.classList.add('hidden');
      addKwBtn.classList.remove('hidden');
    }
    updateScanButtonLabel();
  });
});

$('#scanChips').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip-btn');
  if (chip) {
    chip.classList.toggle('active');
    updateScanButtonLabel();
    return;
  }
  if (e.target.id === 'btnClearKeywords') {
    $$('#scanChips .chip-btn.active').forEach((c) => c.classList.remove('active'));
    $('#scanInput').value = '';
    updateScanButtonLabel();
  }
});

$('#btnAddKeyword').addEventListener('click', () => {
  const kw = $('#scanInput').value.trim();
  if (!kw) {
    showToast('Nhập từ khóa trước khi thêm');
    return;
  }
  const existing = $$('#scanChips .chip-btn').find(
    (c) => (c.dataset.q || '').toLowerCase() === kw.toLowerCase()
  );
  if (existing) {
    existing.classList.add('active');
  } else {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn active';
    btn.dataset.q = kw;
    btn.textContent = kw;
    const clearBtn = $('#btnClearKeywords');
    $('#scanChips').insertBefore(btn, clearBtn);
  }
  $('#scanInput').value = '';
  updateScanButtonLabel();
});

$('#scanInput').addEventListener('input', updateScanButtonLabel);

async function renderSavedGroups() {
  try {
    const { settings } = await api('/api/settings');
    state.settings = settings;
    const groups = (settings.targetGroups || []).filter((g) => g && g.url && !g.url.includes('example'));
    const container = $('#savedGroupsList');
    const scanAllBtn = $('#btnScanAllGroups');

    if (!groups.length) {
      scanAllBtn.classList.add('hidden');
      container.innerHTML = `<div class="hint">Chưa lưu Group nào. Dán link các Group Freelancer / Chủ shop / IT bạn đã tham gia vào ô trên rồi bấm <strong>Lưu Group</strong>.</div>`;
      return;
    }

    scanAllBtn.classList.remove('hidden');
    scanAllBtn.textContent = `Quét tất cả ${groups.length} Group`;

    container.innerHTML = groups
      .map(
        (g, idx) => `
        <div class="group-item">
          <div class="group-item-url" title="${escapeHtml(g.url)}"><strong>${escapeHtml(g.name || `Group ${idx + 1}`)}</strong> · ${escapeHtml(g.url)}</div>
          <div class="group-item-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-group-scan="${escapeHtml(g.url)}">Quét</button>
            <button type="button" class="btn btn-ghost btn-sm danger" data-group-del="${idx}">Xóa</button>
          </div>
        </div>
      `
      )
      .join('');
  } catch {}
}

$('#btnAddGroup').addEventListener('click', async () => {
  const rawUrl = $('#scanInput').value.trim();
  if (!rawUrl || !rawUrl.includes('facebook.com/groups/')) {
    showToast('Vui lòng dán đúng link Facebook Group (có chứa facebook.com/groups/...)');
    return;
  }
  const { settings } = await api('/api/settings');
  const existing = (settings.targetGroups || []).filter((g) => g && g.url && !g.url.includes('example'));
  const slug = rawUrl.match(/facebook\.com\/groups\/([^/?#]+)/)?.[1] || 'Facebook Group';
  if (existing.some((g) => g.url === rawUrl)) {
    showToast('Group này đã có trong danh sách rồi');
    return;
  }
  existing.push({ name: slug, url: rawUrl });
  await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ targetGroups: existing })
  });
  $('#scanInput').value = '';
  showToast('Đã lưu Group vào danh sách săn Job');
  renderSavedGroups();
});

$('#savedGroupsList').addEventListener('click', async (e) => {
  const scanBtn = e.target.closest('button[data-group-scan]');
  if (scanBtn) {
    $('#scanInput').value = scanBtn.dataset.groupScan;
    runDirectScan();
    return;
  }
  const delBtn = e.target.closest('button[data-group-del]');
  if (delBtn) {
    const idx = Number(delBtn.dataset.groupDel);
    const { settings } = await api('/api/settings');
    const groups = (settings.targetGroups || []).filter((g) => g && g.url && !g.url.includes('example'));
    groups.splice(idx, 1);
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ targetGroups: groups })
    });
    renderSavedGroups();
  }
});

function getGroupFilters() {
  return {
    datePosted: $('#groupFilterDate')?.value || '',
    recentPosts: Boolean($('#groupFilterRecent')?.checked),
    exactPhrase: Boolean($('#groupFilterExact')?.checked)
  };
}

$('#groupKeywordChips')?.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip-btn');
  if (!chip) return;
  $('#groupKeywordInput').value = chip.dataset.gkw ?? '';
});

$('#btnScanAllGroups').addEventListener('click', async () => {
  if (state.isScanning) return;
  state.isScanning = true;
  const btn = $('#btnScanAllGroups');
  btn.disabled = true;
  btn.textContent = 'Đang quét các Group...';
  setLiveMsg('Đang lần lượt mở và quét bài mới nhất trong các Group đã lưu...');
  const pollTimer = setInterval(() => {
    refreshScannerStatus();
    fetchLeads().catch(() => {});
  }, 2000);

  try {
    const res = await api('/api/scanner/scan-groups', {
      method: 'POST',
      body: JSON.stringify({
        groupKeyword: $('#groupKeywordInput').value.trim(),
        scrollRounds: Number($('#scanDepth').value),
        filters: getGroupFilters()
      })
    });
    const msg = `Đã quét ${res.groupsScanned} Group (${res.scanned} bài, loại ${res.droppedJunk} bài không liên quan) → lọc ra ${res.qualified} khách đạt chuẩn!`;
    setLiveMsg(msg, 'ok');
    showToast(msg);
    if (res.qualified === 0 && res.scanned > 0 && state.status === 'qualified') {
      $$('.pill[data-status]').forEach((b) => b.classList.toggle('active', b.dataset.status === 'all'));
      state.status = 'all';
    }
    await fetchLeads();
  } catch (err) {
    setLiveMsg(err.message, 'err');
    showToast(err.message);
  } finally {
    clearInterval(pollTimer);
    state.isScanning = false;
    btn.disabled = false;
    renderSavedGroups();
    refreshScannerStatus();
  }
});

renderSavedGroups();

// Tìm Group săn Job trực tiếp trên Facebook
$('#btnToggleFindGroups').addEventListener('click', () => {
  $('#findGroupPanel').classList.toggle('hidden');
});

$$('[data-gq]').forEach((chip) => {
  chip.addEventListener('click', () => {
    $('#findGroupInput').value = chip.dataset.gq;
  });
});

async function runFindGroups() {
  if (state.isScanning) return;
  const q = $('#findGroupInput').value.trim() || 'freelancer thiết kế website';
  state.isScanning = true;
  const btn = $('#btnFindGroups');
  btn.disabled = true;
  btn.textContent = 'Đang tìm...';
  $('#foundGroupsList').innerHTML = `<div class="hint">Đang tìm các Group Facebook phù hợp cho "${escapeHtml(q)}"...</div>`;

  try {
    const res = await api('/api/scanner/find-groups', {
      method: 'POST',
      body: JSON.stringify({ query: q })
    });
    const groups = res.groups || [];
    if (!groups.length) {
      $('#foundGroupsList').innerHTML = `<div class="hint">Không tìm thấy Group nào cho "${escapeHtml(q)}". Hãy thử từ khóa ngắn hơn.</div>`;
      return;
    }

    $('#foundGroupsList').innerHTML = groups
      .map(
        (g) => `
        <div class="group-item">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:500;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              ${escapeHtml(g.name)}
              ${
                g.joined
                  ? '<span class="badge badge-green" style="margin-left:6px;font-size:11px;padding:1px 7px;">Đã tham gia</span>'
                  : g.pending
                    ? '<span class="badge badge-amber" style="margin-left:6px;font-size:11px;padding:1px 7px;">Chờ duyệt</span>'
                    : '<span class="badge" style="margin-left:6px;font-size:11px;padding:1px 7px;">Chưa tham gia</span>'
              }
            </div>
            ${g.meta ? `<div class="hint" style="font-size:11.5px;">${escapeHtml(g.meta)}</div>` : ''}
          </div>
          <div class="group-item-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-open-group="${escapeHtml(g.url)}">${g.joined ? 'Mở Group ↗' : 'Mở để tham gia ↗'}</button>
            <button type="button" class="btn btn-primary btn-sm" data-save-found-url="${escapeHtml(g.url)}" data-save-found-name="${escapeHtml(g.name)}">+ Lưu quét</button>
          </div>
        </div>
      `
      )
      .join('');
  } catch (err) {
    $('#foundGroupsList').innerHTML = `<div class="hint" style="color:var(--red);">${escapeHtml(err.message)}</div>`;
    showToast(err.message);
  } finally {
    state.isScanning = false;
    btn.disabled = false;
    btn.textContent = 'Tìm Group';
    refreshScannerStatus();
  }
}

$('#btnFindGroups').addEventListener('click', runFindGroups);
$('#findGroupInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runFindGroups();
  }
});

$('#foundGroupsList').addEventListener('click', async (e) => {
  const openBtn = e.target.closest('button[data-open-group]');
  if (openBtn) {
    const url = openBtn.dataset.openGroup;
    try {
      await api('/api/scanner/open-post', {
        method: 'POST',
        body: JSON.stringify({ url })
      });
      showToast('Đã mở Group trên cửa sổ Chrome — bạn bấm "Tham gia nhóm" rồi quay lại nhé!');
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return;
  }

  const saveBtn = e.target.closest('button[data-save-found-url]');
  if (saveBtn) {
    const url = saveBtn.dataset.saveFoundUrl;
    const name = saveBtn.dataset.saveFoundName || 'Facebook Group';
    const { settings } = await api('/api/settings');
    const existing = (settings.targetGroups || []).filter((g) => g && g.url && !g.url.includes('example'));
    if (existing.some((g) => g.url === url)) {
      showToast('Group này đã có trong danh sách rồi');
      return;
    }
    existing.push({ name, url });
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ targetGroups: existing })
    });
    saveBtn.textContent = '✓ Đã lưu';
    saveBtn.disabled = true;
    showToast(`Đã lưu "${name}" vào danh sách săn Job`);
    renderSavedGroups();
  }
});

// (Chip clicks handled by #scanChips multi-select listener above)

$('#btnFbLogin').addEventListener('click', async () => {
  const btn = $('#btnFbLogin');
  btn.disabled = true;
  btn.textContent = 'Đang mở Chrome...';
  try {
    const res = await api('/api/scanner/login', { method: 'POST' });
    setLiveMsg(res.message, res.loggedIn ? 'ok' : '');
    showToast(res.loggedIn ? 'Đã kết nối Facebook!' : 'Hãy đăng nhập Facebook trên cửa sổ Chrome vừa mở.');
    await refreshScannerStatus();
  } catch (err) {
    setLiveMsg(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Đăng nhập Facebook (1 lần)';
  }
});

$('#btnFbClose').addEventListener('click', async () => {
  await api('/api/scanner/close', { method: 'POST' });
  showToast('Đã đóng cửa sổ Chrome quét nền');
  refreshScannerStatus();
});

$('#btnFbLogout').addEventListener('click', async () => {
  if (!confirm('Đăng xuất và xóa toàn bộ phiên đăng nhập Facebook đã lưu trên máy này?')) return;
  const btn = $('#btnFbLogout');
  btn.disabled = true;
  try {
    const res = await api('/api/scanner/logout', { method: 'POST' });
    showToast(res.message || 'Đã đăng xuất Facebook thành công');
    setLiveMsg('');
    await refreshScannerStatus();
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
  }
});

async function loadMonitorStatus() {
  try {
    const res = await api('/api/monitor/status');
    const cfg = res.config || {};
    $('#chkAutoMonitor').checked = Boolean(cfg.enabled);
    $('#selMonitorInterval').value = String(cfg.intervalMinutes || 15);
    if (cfg.groupKeyword !== undefined) {
      $('#groupKeywordInput').value = cfg.groupKeyword;
    }
    const st = res.state || {};
    if (cfg.enabled && st.nextRunAt) {
      const nextTime = new Date(st.nextRunAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      $('#monitorStatusText').textContent = `Đang bật · Lần quét tới: ${nextTime}${st.lastSummary ? ` (${st.lastSummary})` : ''}`;
    } else {
      $('#monitorStatusText').textContent = 'Đang tắt';
    }
  } catch {}
}

async function saveMonitorConfig() {
  try {
    const res = await api('/api/monitor/config', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: $('#chkAutoMonitor').checked,
        intervalMinutes: Number($('#selMonitorInterval').value),
        groupKeyword: $('#groupKeywordInput').value.trim()
      })
    });
    showToast(res.config.enabled ? `Đã bật tự động quét mỗi ${res.config.intervalMinutes} phút` : 'Đã tắt tự động quét định kỳ');
    loadMonitorStatus();
  } catch (err) {
    showToast(err.message);
  }
}

$('#chkAutoMonitor').addEventListener('change', saveMonitorConfig);
$('#selMonitorInterval').addEventListener('change', () => {
  if ($('#chkAutoMonitor').checked) saveMonitorConfig();
});
loadMonitorStatus();

async function runDirectScan() {
  if (state.isScanning) return;
  const val = $('#scanInput').value.trim();
  const selectedQueries = state.scanMode === 'search' ? getSelectedKeywords() : [];

  if (state.scanMode === 'group' && !val) {
    showToast('Vui lòng dán link Facebook Group');
    return;
  }
  if (state.scanMode === 'search' && selectedQueries.length === 0) {
    showToast('Vui lòng chọn hoặc nhập ít nhất 1 từ khóa tìm kiếm');
    return;
  }

  state.isScanning = true;
  const btn = $('#btnScanNow');
  btn.disabled = true;
  btn.textContent = selectedQueries.length > 1 ? `Đang quét ${selectedQueries.length} tab...` : 'Đang quét...';
  setLiveMsg(
    selectedQueries.length > 1
      ? `Đang mở song song các tab Facebook cho ${selectedQueries.length} từ khóa: ${selectedQueries.join(', ')}...`
      : 'Đang mở Facebook và quét bài viết mới nhất...'
  );

  const pollTimer = setInterval(() => {
    refreshScannerStatus();
    fetchLeads().catch(() => {});
  }, 2000);

  try {
    const scrollRounds = Number($('#scanDepth').value);
    const maxPosts = scrollRounds >= 12 ? 50 : scrollRounds >= 8 ? 30 : 15;
    const payload =
      state.scanMode === 'group'
        ? {
            mode: 'group',
            groupUrl: val,
            query: $('#groupKeywordInput').value.trim(),
            scrollRounds,
            maxPosts,
            filters: getGroupFilters()
          }
        : {
            mode: 'search',
            query: selectedQueries[0],
            queries: selectedQueries,
            scrollRounds,
            maxPosts,
            filters: {
              postsFrom: $('#filterPostsFrom').value,
              datePosted: $('#filterDatePosted').value,
              recentPosts: $('#filterRecentPosts').checked,
              exactPhrase: $('#filterExactPhrase').checked
            }
          };

    const res = await api('/api/scanner/scan', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    const msg = `Quét ${res.scanned} bài thật (loại thẳng ${res.droppedJunk || 0} bài rác/không liên quan, ${res.duplicates} bài trùng) → giữ lại ${res.qualified} bài phù hợp!`;
    setLiveMsg(msg, 'ok');
    showToast(msg);
    await fetchLeads();
  } catch (err) {
    setLiveMsg(err.message, 'err');
    showToast(err.message);
  } finally {
    clearInterval(pollTimer);
    state.isScanning = false;
    btn.disabled = false;
    updateScanButtonLabel();
    refreshScannerStatus();
  }
}

$('#btnScanNow').addEventListener('click', runDirectScan);
$('#scanInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runDirectScan();
  }
});

refreshScannerStatus();

$('#btnExportExcel').addEventListener('click', () => {
  const params = new URLSearchParams({ status: state.status, q: state.q });
  window.location.href = `/api/leads/export?${params.toString()}`;
  showToast('Đang tải file Excel (.xlsx)...');
});

$('#btnRefresh').addEventListener('click', () => {
  fetchLeads();
  showToast('Đã làm mới danh sách');
});

$('#btnClearAll').addEventListener('click', async () => {
  if (!confirm('Xóa toàn bộ bài viết đã lưu và đặt lại thống kê?')) return;
  await api('/api/leads', { method: 'DELETE' });
  showToast('Đã xóa sạch danh sách');
  fetchLeads();
});

$('#leadsList').addEventListener('change', async (e) => {
  const select = e.target.closest('select[data-action="status-change"]');
  if (!select) return;
  const card = select.closest('.lead-card');
  const id = card?.dataset.id;
  if (!id) return;
  try {
    await api(`/api/leads/${id}/contact`, {
      method: 'PATCH',
      body: JSON.stringify({ contactStatus: select.value })
    });
    showToast(`Đã cập nhật trạng thái: ${CONTACT_LABELS[select.value] || select.value}`);
    fetchLeads();
  } catch (err) {
    showToast(err.message);
  }
});

$('#leadsList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const card = btn.closest('.lead-card');
  const id = card?.dataset.id;
  const action = btn.dataset.action;

  if (action === 'go-post') {
    const targetUrl = btn.dataset.url;
    if (!targetUrl) return;
    try {
      await api('/api/scanner/open-post', {
        method: 'POST',
        body: JSON.stringify({ url: targetUrl })
      });
      showToast('Đã mở bài viết trên cửa sổ Chrome đã đăng nhập Facebook!');
    } catch {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
  } else if (action === 'outreach') {
    const lead = state.leads.find((l) => l.id === id);
    if (lead) openOutreachModal(lead);
  } else if (action === 'copy') {
    await navigator.clipboard.writeText(btn.dataset.reply || '');
    showToast('Đã sao chép câu mở lời');
  } else if (action === 'feedback') {
    const val = btn.classList.contains('active') ? null : btn.dataset.val;
    await api(`/api/leads/${id}/feedback`, {
      method: 'PATCH',
      body: JSON.stringify({ feedback: val })
    });
    showToast(val === 'good' ? 'Đã đánh dấu: Chuẩn khách (AI sẽ học theo)' : val === 'spam' ? 'Đã đánh dấu: Spam (AI sẽ tránh)' : 'Đã bỏ đánh dấu');
    fetchLeads();
  } else if (action === 'delete') {
    await api(`/api/leads/${id}`, { method: 'DELETE' });
    fetchLeads();
  }
});

function openOutreachModal(lead) {
  state.activeModalLead = lead;
  state.activeTemplate = 'comment';

  $('#modalTitle').textContent = `Liên hệ: ${lead.authorName}`;
  $('#modalSub').textContent = `${lead.groupName} · ${lead.ai?.projectType || 'Dự án Web'}`;
  $('#modalStatus').value = lead.contactStatus || 'new';
  $('#modalNote').value = lead.contactNote || '';

  const contacts = lead.contacts || {};
  const isSample = String(lead.postId || '').startsWith('sample-') || String(lead.postUrl || '').includes('/groups/example/');

  const infoChips = [];
  if (contacts.zaloLinks?.length) {
    contacts.zaloLinks.forEach((z) => infoChips.push(`<span class="badge badge-green">SĐT / Zalo: ${escapeHtml(z.phone)}</span>`));
  }
  if (contacts.emails?.length) {
    contacts.emails.forEach((em) => infoChips.push(`<span class="badge">Email: ${escapeHtml(em)}</span>`));
  }
  if (contacts.messengerUrl) {
    infoChips.push(`<span class="badge badge-green">Có link Messenger</span>`);
  }
  if (!infoChips.length) {
    infoChips.push(`<span class="badge">Chưa có SĐT trong bài — liên hệ qua Comment/Inbox Facebook</span>`);
  }
  $('#modalContacts').innerHTML = infoChips.join('');

  $$('.modal-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tpl === 'comment'));
  $('#modalMessage').value = lead.templates?.comment || lead.ai?.suggestedReply || '';

  const actions = [];
  if (lead.goToPost?.url) {
    const postBtnLabel =
      lead.goToPost.mode === 'exact'
        ? 'Sao chép &amp; Đi đến bài viết ↗'
        : `Sao chép &amp; ${escapeHtml(lead.goToPost.label)}`;
    actions.push(`<button type="button" class="btn btn-primary btn-sm" data-outreach-go="post" data-url="${escapeHtml(lead.goToPost.url)}">${postBtnLabel}</button>`);
  }
  if (contacts.zaloLinks?.[0]) {
    actions.push(`<button type="button" class="btn btn-primary btn-sm" data-outreach-go="zalo" data-url="${escapeHtml(contacts.zaloLinks[0].url)}">Sao chép &amp; Nhắn Zalo (${escapeHtml(contacts.zaloLinks[0].phone)})</button>`);
  }
  if (contacts.messengerUrl) {
    actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-outreach-go="messenger" data-url="${escapeHtml(contacts.messengerUrl)}">Sao chép &amp; Mở Messenger</button>`);
  }
  if (contacts.emails?.[0]) {
    actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-outreach-go="email" data-email="${escapeHtml(contacts.emails[0])}">Sao chép &amp; Gửi Email</button>`);
  }
  actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-outreach-go="copy">Chỉ sao chép tin nhắn</button>`);
  $('#modalActions').innerHTML = actions.join('');

  $('#outreachModal').classList.remove('hidden');
}

function closeOutreachModal() {
  $('#outreachModal').classList.add('hidden');
  state.activeModalLead = null;
}

$('#btnCloseModal').addEventListener('click', closeOutreachModal);
$('#outreachModal').addEventListener('click', (e) => {
  if (e.target.id === 'outreachModal') closeOutreachModal();
});

$$('.modal-tabs .tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    if (!state.activeModalLead) return;
    $$('.modal-tabs .tab').forEach((b) => b.classList.remove('active'));
    tabBtn.classList.add('active');
    const tpl = tabBtn.dataset.tpl;
    state.activeTemplate = tpl;
    $('#modalMessage').value = state.activeModalLead.templates?.[tpl] || '';
  });
});

$('#modalActions').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-outreach-go]');
  if (!btn || !state.activeModalLead) return;

  const text = $('#modalMessage').value.trim();
  const mode = btn.dataset.outreachGo;
  if (text) {
    await navigator.clipboard.writeText(text);
  }

  let nextStatus = null;
  if (mode === 'post') {
    const targetUrl = btn.dataset.url || state.activeModalLead.postUrl;
    try {
      await api('/api/scanner/open-post', {
        method: 'POST',
        body: JSON.stringify({ url: targetUrl })
      });
    } catch {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
    nextStatus = 'commented';
    showToast('Đã sao chép mẫu & mở bài viết trên Chrome — dán (Cmd+V) để bình luận!');
  } else if (mode === 'zalo') {
    window.open(btn.dataset.url, '_blank', 'noopener,noreferrer');
    nextStatus = 'messaged';
    showToast('Đã sao chép mẫu & mở Zalo — dán (Cmd+V) để gửi ngay!');
  } else if (mode === 'messenger') {
    window.open(btn.dataset.url, '_blank', 'noopener,noreferrer');
    nextStatus = 'messaged';
    showToast('Đã sao chép mẫu & mở Messenger — dán (Cmd+V) để gửi!');
  } else if (mode === 'email') {
    const subject = encodeURIComponent(`Hỗ trợ triển khai ${state.activeModalLead.ai?.projectType || 'dự án website'}`);
    const body = encodeURIComponent(text);
    window.open(`mailto:${btn.dataset.email}?subject=${subject}&body=${body}`, '_blank');
    nextStatus = 'messaged';
    showToast('Đã mở trình gửi Email kèm sẵn nội dung!');
  } else {
    showToast('Đã sao chép tin nhắn vào bộ nhớ tạm');
  }

  if (nextStatus && $('#modalStatus').value === 'new') {
    $('#modalStatus').value = nextStatus;
    await api(`/api/leads/${state.activeModalLead.id}/contact`, {
      method: 'PATCH',
      body: JSON.stringify({ contactStatus: nextStatus, contactNote: $('#modalNote').value.trim() })
    });
    fetchLeads();
  }
});

$('#btnSaveContact').addEventListener('click', async () => {
  if (!state.activeModalLead) return;
  try {
    await api(`/api/leads/${state.activeModalLead.id}/contact`, {
      method: 'PATCH',
      body: JSON.stringify({
        contactStatus: $('#modalStatus').value,
        contactNote: $('#modalNote').value.trim()
      })
    });
    showToast('Đã lưu trạng thái chăm sóc khách hàng');
    closeOutreachModal();
    fetchLeads();
  } catch (err) {
    showToast(err.message);
  }
});

$('#testForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btnRunTest');
  btn.disabled = true;
  btn.textContent = 'Đang phân tích...';

  try {
    const payload = {
      authorName: $('#testAuthor').value.trim() || 'Khách test',
      groupName: $('#testGroup').value.trim() || 'Kiểm thử thủ công',
      postUrl: $('#testUrl').value.trim(),
      content: $('#testContent').value.trim()
    };
    const res = await api('/api/ingest', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    const outcome = res.results?.[0];
    const box = $('#testResult');
    box.classList.remove('hidden');
    if (outcome?.status === 'duplicate') {
      box.innerHTML = `<div class="hint">Bài viết này đã tồn tại trong hệ thống (trùng nội dung).</div>` + renderLeadCard(outcome.lead);
    } else if (outcome?.lead) {
      box.innerHTML = renderLeadCard(outcome.lead);
    }
    fetchLeads();
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Phân tích ngay';
  }
});

$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        telegramEnabled: $('#setTelegramEnabled').checked,
        telegramBotToken: $('#setTelegramToken').value.trim(),
        telegramChatId: $('#setTelegramChatId').value.trim(),
        whitelistKeywords: splitKeywords($('#setWhitelist').value),
        blacklistKeywords: splitKeywords($('#setBlacklist').value),
        outreachProfile: {
          senderName: $('#setSenderName').value.trim() || 'Mình',
          zaloPhone: $('#setSenderZalo').value.trim(),
          portfolioUrl: $('#setPortfolioUrl').value.trim(),
          bioNote: $('#setBioNote').value.trim()
        }
      })
    });
    showToast('Đã lưu cấu hình thành công');
    fetchLeads();
  } catch (err) {
    showToast(err.message);
  }
});

$('#btnTestTelegram').addEventListener('click', async () => {
  try {
    const res = await api('/api/telegram/test', {
      method: 'POST',
      body: JSON.stringify({
        telegramBotToken: $('#setTelegramToken').value.trim(),
        telegramChatId: $('#setTelegramChatId').value.trim()
      })
    });
    showToast(res.message);
  } catch (err) {
    showToast(err.message);
  }
});

// Initial load & light auto-refresh every 15s when on feed tab
fetchLeads();
setInterval(() => {
  if ($('#tab-feed').classList.contains('active')) {
    fetchLeads().catch(() => {});
  }
}, 15000);
