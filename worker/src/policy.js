export function isAllowedOrigin(origin, env = {}) {
  if (!origin) return false;
  const allowed = String(env.ALLOWED_ORIGINS || 'https://vuvankhanh.pages.dev')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (allowed.includes(origin)) return true;
  return env.ALLOW_PAGES_PREVIEW_ORIGINS === 'true'
    && /^https:\/\/[a-z0-9-]+\.vuvankhanh\.pages\.dev$/.test(origin);
}

export function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || ''))
    && String(value).length <= 160;
}

export function validSlug(value) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(value || ''))
    && String(value).length <= 160;
}

const LINK_PATTERN = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|vn|io|me|info|xyz|top|click)\b)/i;
const CONTACT_PATTERN = /(?:[^\s@]+@[^\s@]+\.[^\s@]+|(?:\+?84|0)(?:[\s.-]?\d){8,10})/i;
const SPAM_PATTERN = /\b(?:casino|betting|viagra|crypto giveaway|kiếm tiền nhanh|vay tiền|nhà cái|cá cược|đánh bạc|sex|porn)\b/i;

export function classifyComment({ authorName = '', body = '' } = {}) {
  const text = String(body).trim();
  const reasons = [];
  if (LINK_PATTERN.test(text)) reasons.push('contains_link');
  if (CONTACT_PATTERN.test(text)) reasons.push('contains_contact');
  if (SPAM_PATTERN.test(`${authorName} ${text}`)) reasons.push('spam_keyword');
  if (/(.)\1{9,}/u.test(text)) reasons.push('repeated_characters');
  const letters = text.replace(/[^A-Za-zÀ-ỹ]/g, '');
  if (letters.length >= 40 && letters.replace(/[^A-ZÀ-Ỹ]/g, '').length / letters.length > 0.75) {
    reasons.push('excessive_caps');
  }
  return {
    status: reasons.length ? 'pending' : 'approved',
    reasons,
  };
}

export function formTimingLooksHuman(formStartedAt, nowMs = Date.now()) {
  const started = Number(formStartedAt);
  if (!Number.isFinite(started)) return false;
  const elapsed = nowMs - started;
  return elapsed >= 2000 && elapsed <= 2 * 60 * 60 * 1000;
}
