import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

export const DEFAULT_SETTINGS = {
  aiProvider: process.env.AI_PROVIDER || 'gemini', // 'gemini' | 'openai' | 'heuristic'
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  geminiModel: 'gemini-2.5-flash',
  openaiModel: 'gpt-4o-mini',
  confidenceThreshold: 75,
  telegramEnabled: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  whitelistKeywords: [
    'làm web',
    'làm website',
    'làm 1 web',
    'làm con web',
    'thiết kế web',
    'thiết kế website',
    'code web',
    'code website',
    'cần người code',
    'tìm bạn code',
    'thuê code',
    'tìm dev',
    'cần dev',
    'tìm coder',
    'xây dựng web',
    'xây dựng website',
    'lập trình web',
    'tạo web',
    'tạo website',
    'sửa web',
    'sửa website',
    'web bị lỗi',
    'nâng cấp web',
    'nâng cấp website',
    'landing page',
    'web bán hàng',
    'website bán hàng',
    'web giới thiệu',
    'website giới thiệu',
    'web app',
    'thuê làm web',
    'báo giá web',
    'báo giá website'
  ],
  blacklistKeywords: [
    'mình nhận làm web',
    'em nhận làm web',
    'bên em chuyên',
    'bên mình chuyên',
    'bên em có sẵn mẫu',
    'dịch vụ thiết kế web',
    'trọn gói chỉ từ',
    'chỉ từ',
    'web giá rẻ',
    'đ/trang',
    'k/trang',
    'tặng kèm tên miền',
    'tặng hosting',
    'liên hệ zalo em',
    'liên hệ em',
    'inbox ngay cho fanpage',
    'tuyển nhân viên',
    'tuyển lập trình viên',
    'tuyển dụng',
    'làm việc tại văn phòng',
    'full-time',
    'fulltime',
    'tuyển thực tập',
    'sinh viên tìm việc',
    'tìm việc freelance',
    'nhận dạy code',
    'khóa học',
    'thi công nội thất',
    'thang máy'
  ],
  targetGroups: [],
  outreachProfile: {
    senderName: 'Mình',
    portfolioUrl: '',
    zaloPhone: '',
    bioNote: 'chuyên thiết kế & lập trình website trọn gói'
  },
  autoMonitor: {
    enabled: false,
    intervalMinutes: 15,
    groupKeyword: 'làm web'
  }
};

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initial = {
      leads: [],
      settings: { ...DEFAULT_SETTINGS },
      stats: {
        totalScanned: 0,
        rejectedLayer1: 0,
        rejectedLayer2: 0,
        qualifiedLeads: 0,
        telegramSent: 0
      }
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
  }
}

export function loadDb() {
  ensureDb();
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      stats: {
        totalScanned: 0,
        rejectedLayer1: 0,
        rejectedLayer2: 0,
        qualifiedLeads: 0,
        telegramSent: 0,
        ...(parsed.stats || {})
      }
    };
  } catch {
    return {
      leads: [],
      settings: { ...DEFAULT_SETTINGS },
      stats: {
        totalScanned: 0,
        rejectedLayer1: 0,
        rejectedLayer2: 0,
        qualifiedLeads: 0,
        telegramSent: 0
      }
    };
  }
}

export function saveDb(db) {
  ensureDb();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

export function hashContent(text) {
  const normalized = (text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .trim();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

export function findDuplicate(db, postId, contentHash) {
  return db.leads.find(
    (item) => (postId && item.postId === postId) || (contentHash && item.contentHash === contentHash)
  );
}

export function detectMultiGroupSeeding(db, authorName, contentHash) {
  if (!authorName || authorName === 'Ẩn danh') return false;
  const now = Date.now();
  const windowMs = 24 * 60 * 60 * 1000;
  const recentByAuthor = db.leads.filter((item) => {
    const age = now - new Date(item.ingestedAt).getTime();
    return (
      age <= windowMs &&
      item.authorName &&
      item.authorName.toLowerCase() === authorName.toLowerCase()
    );
  });
  return recentByAuthor.length >= 2 || recentByAuthor.some((i) => i.contentHash === contentHash);
}

export function getRecentFeedbackExamples(db, limit = 8) {
  return db.leads
    .filter((l) => l.feedback === 'good' || l.feedback === 'spam')
    .slice(0, limit)
    .map((l) => ({
      content: l.content.slice(0, 280),
      label: l.feedback === 'good' ? 'BUYER_LEAD' : 'NOT_A_LEAD_SPAM'
    }));
}
