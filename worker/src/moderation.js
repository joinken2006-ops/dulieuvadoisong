export const COMMENT_STATUSES = ['pending', 'approved', 'rejected', 'spam'];

const TRANSITIONS = {
  pending: ['approved', 'rejected', 'spam'],
  approved: ['pending', 'rejected', 'spam'],
  rejected: ['pending', 'approved', 'spam'],
  spam: ['pending', 'approved', 'rejected'],
};

export function isCommentStatus(value) {
  return COMMENT_STATUSES.includes(value);
}

export function canTransitionComment(from, to) {
  return isCommentStatus(from) && isCommentStatus(to) && from !== to && TRANSITIONS[from].includes(to);
}

export function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try { cookies[name] = decodeURIComponent(value); } catch { cookies[name] = value; }
  }
  return cookies;
}

export function moderationListParams(searchParams) {
  const status = searchParams.get('status') || 'pending';
  const page = Math.max(1, Math.min(10000, Number.parseInt(searchParams.get('page') || '1', 10) || 1));
  const pageSize = Math.max(5, Math.min(100, Number.parseInt(searchParams.get('pageSize') || '30', 10) || 30));
  return {
    status: status === 'all' || isCommentStatus(status) ? status : null,
    q: String(searchParams.get('q') || '').trim().slice(0, 120),
    postSlug: String(searchParams.get('postSlug') || '').trim().slice(0, 160),
    page,
    pageSize,
  };
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
  }[char]));
}
