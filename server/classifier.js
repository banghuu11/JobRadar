/**
 * Bộ lọc Người Mua Thuần (Buyer-Only Keyword Filter — Không dùng LLM)
 * Một bài viết CHỈ ĐƯỢC GIỮ LẠI khi thỏa mãn ĐỒNG THỜI 3 điều kiện:
 * 1. Có từ khóa về chủ đề làm Website (đã loại bỏ footer "Website: https://...").
 * 2. PHẢI có ít nhất 1 cụm từ Người Mua đang hỏi thuê (Buyer Intent).
 * 3. KHÔNG chứa dấu hiệu Người Bán / Agency chào hàng / Tuyển dụng nhân sự (cả trong nội dung lẫn tên người đăng).
 */

function normalizeText(str = '') {
  return str
    .toLowerCase()
    .replace(/website\s*[:\-]?\s*(?:https?:\/\/|www\.)?\S+\.\S+/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Các cụm từ bắt buộc thể hiện NGƯỜI ĐĂNG ĐANG ĐI THUÊ / TÌM NGƯỜI LÀM (không phải người đi chào bán)
export const BUYER_INTENT_PHRASES = [
  'cần làm web',
  'cần làm website',
  'cần làm landing page',
  'cần thiết kế web',
  'cần thiết kế website',
  'cần sửa web',
  'muốn làm web',
  'muốn làm website',
  'cần người làm web',
  'cần bạn làm web',
  'cần bên làm web',
  'mình cần làm',
  'mình cần tìm',
  'mình đang cần',
  'mình muốn làm',
  'mình cần thuê',
  'mình cần sửa',
  'em cần làm',
  'em cần tìm',
  'em đang cần',
  'em muốn làm',
  'bên mình cần',
  'bên em cần',
  'cty mình cần',
  'công ty mình cần',
  'shop mình cần',
  'cần tìm người làm',
  'cần tìm bạn làm',
  'cần tìm bên làm',
  'cần tìm đơn vị',
  'cần tìm dev',
  'cần tìm coder',
  'cần tìm freelancer',
  'tìm người làm web',
  'tìm bạn làm web',
  'tìm bên làm web',
  'tìm dev làm web',
  'tìm người sửa web',
  'cần thuê làm web',
  'cần làm 1 web',
  'cần làm con web',
  'ai nhận làm',
  'có ai nhận',
  'bạn nào nhận',
  'bác nào nhận',
  'anh chị nào nhận',
  'ai làm được web',
  'ai biết làm web',
  'giới thiệu bên làm web',
  'giới thiệu chỗ làm web',
  'cần báo giá',
  'xin báo giá',
  'cho mình xin báo giá',
  'báo giá giúp',
  'nhờ báo giá',
  'ib báo giá',
  'inbox báo giá',
  'gửi báo giá',
  'gửi portfolio'
];

// Dấu hiệu NGƯỜI BÁN / AGENCY / TUYỂN DỤNG HR -> LOẠI THẲNG TAY
const HARD_SELLER_AND_HR_PHRASES = [
  'mình nhận',
  'em nhận',
  'tôi nhận',
  'bên mình nhận',
  'bên em nhận',
  'team mình nhận',
  'team em nhận',
  'chuyên nhận',
  'mình làm trọn gói',
  'em làm trọn gói',
  'mình chuyên',
  'em chuyên',
  'chuyên thiết kế web',
  'chuyên làm web',
  'ai cần làm',
  'ai đang cần làm',
  'bạn đang cần',
  'bạn cần làm',
  'anh/chị đang cần',
  'doanh nghiệp của bạn đang cần',
  'shop ơi',
  'bạn muốn số hóa',
  'tham khảo nhé',
  'nhắn tin cho',
  'đặt lịch sớm',
  'nhận brief',
  'bước triển khai',
  'ib em',
  'inbox em',
  'liên hệ em',
  'liên hệ ngay',
  'tư vấn miễn phí',
  'check miễn phí',
  'hiring',
  'tuyển dụng',
  'tuyển nhân viên',
  'tuyển người',
  'ứng tuyển',
  'gửi cv',
  'full-time',
  'fulltime',
  'tuyển intern',
  'thực tập sinh',
  'junior',
  'senior',
  'head of',
  'khóa học',
  'học làm',
  'chỉ từ',
  'đ/trang',
  'k/trang',
  'trọn gói chỉ từ'
];

export function detectProjectType(content = '') {
  if (/bán hàng|giỏ hàng|thanh toán|woocommerce|shopify|ecommerce/i.test(content)) {
    return 'Website bán hàng';
  }
  if (/landing page|chạy ads|quảng cáo/i.test(content)) {
    return 'Landing Page';
  }
  if (/giới thiệu|công ty|doanh nghiệp|profile/i.test(content)) {
    return 'Website giới thiệu';
  }
  if (/web app|hệ thống|quản lý|dashboard|saas|crm/i.test(content)) {
    return 'Web App / Hệ thống';
  }
  if (/sửa|fix|lỗi|nâng cấp|tối ưu/i.test(content)) {
    return 'Sửa / Nâng cấp Web';
  }
  return 'Dự án Website';
}

export function runKeywordFilter(content, settings, { authorType = '' } = {}) {
  const startedAt = performance.now();
  const text = normalizeText(content);

  if (!text || text.length < 15) {
    return {
      passed: false,
      reason: 'Nội dung quá ngắn (< 15 ký tự)',
      matchedWhitelist: [],
      matchedBuyerSignals: [],
      matchedBlacklist: [],
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  // 0. Dấu vân tay Khách thật vs Agency:
  // - Bài đăng từ Fanpage (__typename === 'Page') 99% là Agency/Quảng cáo
  if (authorType === 'Page') {
    return {
      passed: false,
      reason: 'Đăng từ Fanpage (Agency/Dịch vụ), không phải nick cá nhân',
      matchedWhitelist: [],
      matchedBuyerSignals: [],
      matchedBlacklist: ['Fanpage'],
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  // - Bài có >= 3 hashtag (#thietkeweb #seo #webgiare...) 99% là bài quảng cáo/seeding
  const hashtagCount = (String(content).match(/#[\p{L}\p{N}_]+/gu) || []).length;
  if (hashtagCount >= 3) {
    return {
      passed: false,
      reason: `Cấu trúc bài quảng cáo (${hashtagCount} hashtag)`,
      matchedWhitelist: [],
      matchedBuyerSignals: [],
      matchedBlacklist: [`${hashtagCount} hashtags`],
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  // - Bài quá dài (> 1200 ký tự) mà không có dấu hỏi "?" thường là bài PR/blog
  if (content.length > 1200 && !content.includes('?')) {
    return {
      passed: false,
      reason: 'Bài viết quá dài dạng PR/chia sẻ (không có câu hỏi thuê)',
      matchedWhitelist: [],
      matchedBuyerSignals: [],
      matchedBlacklist: ['long-pr-post'],
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  // 1. Chặn bài chứa từ khóa Blacklist (từ cấu hình + danh sách chống Seller/HR cứng)
  const customBlacklist = (settings.blacklistKeywords || []).filter(Boolean);
  const allBlacklist = Array.from(new Set([...HARD_SELLER_AND_HR_PHRASES, ...customBlacklist]));
  const matchedBlacklist = allBlacklist.filter((kw) => text.includes(normalizeText(kw)));

  if (matchedBlacklist.length > 0) {
    return {
      passed: false,
      reason: `Bài chào hàng / tuyển dụng (${matchedBlacklist.slice(0, 3).join(', ')})`,
      matchedWhitelist: [],
      matchedBuyerSignals: [],
      matchedBlacklist,
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  // 3. Kiểm tra từ khóa chủ đề Website
  const whitelist = (settings.whitelistKeywords || []).filter(Boolean);
  const matchedWhitelist = whitelist.filter((kw) => text.includes(normalizeText(kw)));

  if (whitelist.length > 0 && matchedWhitelist.length === 0) {
    return {
      passed: false,
      reason: 'Không chứa từ khóa chủ đề làm Website',
      matchedWhitelist: [],
      matchedBuyerSignals: [],
      matchedBlacklist: [],
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  // 4. BẮT BUỘC có tín hiệu Người Mua đang hỏi thuê (tránh bài blog, chia sẻ kinh nghiệm, tự quảng cáo ẩn)
  const matchedBuyerSignals = BUYER_INTENT_PHRASES.filter((p) => text.includes(p));
  if (matchedBuyerSignals.length === 0) {
    return {
      passed: false,
      reason: 'Không có câu hỏi tìm thuê / xin báo giá từ khách hàng',
      matchedWhitelist,
      matchedBuyerSignals: [],
      matchedBlacklist: [],
      projectType: '',
      latencyMs: Math.round(performance.now() - startedAt)
    };
  }

  return {
    passed: true,
    reason: `Khách cần thuê (${matchedBuyerSignals.slice(0, 2).join(', ')})`,
    matchedWhitelist,
    matchedBuyerSignals,
    matchedBlacklist: [],
    projectType: detectProjectType(content),
    latencyMs: Math.round(performance.now() - startedAt)
  };
}
