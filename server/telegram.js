/**
 * Tích hợp Telegram Bot để bắn thông báo Lead real-time
 */

function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegramLeadAlert(lead, settings) {
  if (!settings.telegramEnabled || !settings.telegramBotToken || !settings.telegramChatId) {
    return { sent: false, reason: 'Telegram chưa được bật hoặc thiếu Token/Chat ID' };
  }

  const lines = [
    `🎯 <b>KHÁCH TÌM LÀM WEB MỚI (${lead.ai.confidence}%)</b>`,
    ``,
    `👤 <b>Người đăng:</b> ${escapeHtml(lead.authorName || 'Không rõ')}`,
    `📌 <b>Group:</b> ${escapeHtml(lead.groupName || 'Facebook')}`,
    `💻 <b>Loại dự án:</b> ${escapeHtml(lead.ai.projectType)}`,
    `💰 <b>Ngân sách:</b> ${escapeHtml(lead.ai.budgetHint)} | ⏱ <b>Mức độ gấp:</b> ${escapeHtml(lead.ai.urgency)}`,
    lead.seedingWarning ? `⚠️ <b>Cảnh báo:</b> Tác giả này vừa đăng nhiều bài tương tự trong 24h` : null,
    ``,
    `📝 <b>Tóm tắt:</b> ${escapeHtml(lead.ai.requirementsSummary)}`,
    ``,
    `💬 <b>Gợi ý mở lời:</b>`,
    `<i>${escapeHtml(lead.ai.suggestedReply || 'Chào bạn, mình có thể hỗ trợ dự án này...')}</i>`,
    ``,
    lead.postUrl ? `🔗 <a href="${escapeHtml(lead.postUrl)}">Mở bài viết gốc ngay</a>` : ''
  ].filter(Boolean);

  const url = `https://api.telegram.org/bot${encodeURIComponent(settings.telegramBotToken)}/sendMessage`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: settings.telegramChatId,
      text: lines.join('\n'),
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  if (!response.ok) {
    const err = await response.text();
    return { sent: false, reason: `Telegram lỗi (${response.status}): ${err.slice(0, 150)}` };
  }

  return { sent: true };
}

export async function sendTelegramTest(settings) {
  if (!settings.telegramBotToken || !settings.telegramChatId) {
    throw new Error('Vui lòng nhập Telegram Bot Token và Chat ID trước khi gửi thử.');
  }

  const url = `https://api.telegram.org/bot${encodeURIComponent(settings.telegramBotToken)}/sendMessage`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: settings.telegramChatId,
      text: '✅ <b>JobRadar</b> đã kết nối Telegram thành công! Khi có khách tìm làm web, thông báo sẽ bắn về đây ngay lập tức.',
      parse_mode: 'HTML'
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Telegram trả lỗi (${response.status}): ${err}`);
  }

  return { ok: true };
}
