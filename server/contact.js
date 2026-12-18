/**
 * Trích xuất thông tin liên hệ (SĐT/Zalo, Email) từ nội dung bài viết
 * và tạo các mẫu tin nhắn cá nhân hóa theo từng kênh.
 */

export function extractContacts(content = '', authorUrl = '') {
  const text = String(content || '');

  // Tìm số điện thoại Việt Nam (03, 05, 07, 08, 09 hoặc +84...) kể cả có dấu chấm / gạch ngang / khoảng trắng
  const phoneRegex = /(?:\+84|84|0)(?:3|5|7|8|9)(?:[\s.\-]*\d){8}\b/g;
  const rawPhones = text.match(phoneRegex) || [];
  const phones = Array.from(
    new Set(
      rawPhones
        .map((p) => p.replace(/[^\d+]/g, ''))
        .map((p) => {
          if (p.startsWith('+84')) return '0' + p.slice(3);
          if (p.startsWith('84') && p.length === 11) return '0' + p.slice(2);
          return p;
        })
        .filter((p) => /^0\d{9}$/.test(p))
    )
  );

  // Tìm email
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emails = Array.from(new Set((text.match(emailRegex) || []).map((e) => e.toLowerCase())));

  // Tạo link Zalo trực tiếp cho từng SĐT
  const zaloLinks = phones.map((phone) => ({
    phone,
    url: `https://zalo.me/${phone}`
  }));

  // Chuẩn hóa link profile & tạo link Messenger nếu có username/id từ authorUrl
  let cleanAuthorUrl = '';
  let messengerUrl = '';
  if (authorUrl && /^https?:\/\//i.test(authorUrl)) {
    try {
      const u = new URL(authorUrl);
      cleanAuthorUrl = `${u.origin}${u.pathname}${u.searchParams.get('id') ? `?id=${u.searchParams.get('id')}` : ''}`;
      const idParam = u.searchParams.get('id');
      if (idParam && /^\d+$/.test(idParam)) {
        messengerUrl = `https://www.facebook.com/messages/t/${idParam}`;
      } else {
        const seg = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
        if (seg && !['groups', 'profile.php', 'pages', 'permalink.php', 'story.php'].includes(seg)) {
          messengerUrl = `https://m.me/${seg}`;
        }
      }
    } catch {
      cleanAuthorUrl = authorUrl;
    }
  }

  return {
    phones,
    zaloLinks,
    emails,
    authorUrl: cleanAuthorUrl,
    messengerUrl
  };
}

export function buildOutreachTemplates(lead, profile = {}) {
  const customerName =
    lead.authorName && lead.authorName !== 'Ẩn danh' && lead.authorName !== 'Khách test'
      ? lead.authorName.split('(')[0].trim()
      : 'bạn';
  const projectType = (lead.ai?.projectType || 'website').toLowerCase();
  const senderName = profile.senderName || 'mình';
  const portfolio = profile.portfolioUrl ? `\nPortfolio dự án bên mình: ${profile.portfolioUrl}` : '';
  const zaloLine = profile.zaloPhone ? `\nZalo trao đổi nhanh: ${profile.zaloPhone}` : '';
  const bioLine = profile.bioNote ? ` (${profile.bioNote})` : '';

  const comment =
    lead.ai?.suggestedReply ||
    `Chào ${customerName}, ${senderName} chuyên nhận làm ${projectType}${bioLine}, giao diện gọn đẹp chuẩn tốc độ. Mình xin phép nhắn tin gửi vài mẫu tương tự kèm báo giá chi tiết để bạn tham khảo nhé!`;

  const inbox = `Chào ${customerName}, mình thấy bạn đang cần làm ${projectType} trên group ${lead.groupName || 'Facebook'}.\n\nMình là ${senderName}${bioLine}, đã triển khai nhiều dự án tương tự. Nếu bạn tiện, cho mình xin thêm vài yêu cầu cụ thể (tính năng chính, mẫu tham khảo nếu có) để mình lên báo giá và timeline rõ ràng gửi bạn nhé.${portfolio}${zaloLine}`;

  const followup = `Chào ${customerName}, không biết bên mình đã tìm được đơn vị/bạn triển khai ${projectType} chưa ạ? Nếu cần tham khảo thêm phương án tối ưu chi phí hoặc xem demo nhanh thì cứ nhắn mình nhé!`;

  return { comment, inbox, followup };
}

/**
 * Tạo cơ chế "Đi đến bài viết" luôn hoạt động:
 * 1. Nếu có permalink thật (/posts/..., /permalink/..., story_fbid=...) -> mở thẳng bài viết.
 * 2. Nếu chỉ có link Group -> mở trang tìm kiếm trong đúng Group đó theo đoạn mở đầu bài viết.
 * 3. Nếu chưa có link (bài dán tay) -> mở tìm kiếm bài viết trên Facebook theo đoạn mở đầu.
 */
export function buildPostNavigation(lead) {
  const postUrl = String(lead.postUrl || '').trim();
  const groupUrl = String(lead.groupUrl || '').trim();
  const isSample =
    String(lead.postId || '').startsWith('sample-') ||
    postUrl.includes('/groups/example/');

  if (isSample) {
    return { url: '', mode: 'sample', label: '' };
  }

  const isExactPermalink =
    /^https?:\/\/(?:www\.|m\.)?facebook\.com\//i.test(postUrl) &&
    (/\/(?:posts|permalink|videos|reel)\/[^/?#]+/i.test(postUrl) ||
      /[?&](?:story_fbid|multi_permalinks|fbid)=/i.test(postUrl));

  if (isExactPermalink) {
    return {
      url: postUrl,
      mode: 'exact',
      label: 'Đi đến bài viết ↗'
    };
  }

  // Trích 7 từ đầu tiên đặc trưng của bài viết để tìm đúng bài trên Facebook
  const snippet = String(lead.content || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 8)
    .join(' ');

  const groupMatch = (groupUrl || postUrl).match(/facebook\.com\/groups\/([^/?#]+)/i);
  if (groupMatch && groupMatch[1] && groupMatch[1] !== 'example' && snippet) {
    return {
      url: `https://www.facebook.com/groups/${groupMatch[1]}/search/?q=${encodeURIComponent(snippet)}`,
      mode: 'group_search',
      label: 'Tìm bài trong Group ↗'
    };
  }

  if (snippet) {
    return {
      url: `https://www.facebook.com/search/posts/?q=${encodeURIComponent(snippet)}`,
      mode: 'fb_search',
      label: 'Tìm bài trên FB ↗'
    };
  }

  return { url: '', mode: 'none', label: '' };
}
