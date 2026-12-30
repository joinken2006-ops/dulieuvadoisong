import { sha256Hex, timingSafeEqual, verifyGitHubSignature } from './security.js';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
});

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean);
  return {
    'access-control-allow-origin': allowed.includes(origin) ? origin : allowed[0] || '*',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization,idempotency-key,x-actor',
    'vary': 'Origin',
  };
}

function now() { return new Date().toISOString(); }
function id(prefix) { return `${prefix}_${crypto.randomUUID()}`; }
function cleanText(value, max) { return String(value || '').trim().slice(0, max); }
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function validSlug(value) { return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value); }

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  return JSON.parse(text);
}

function actorFromToken(request, env) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (env.ADMIN_API_TOKEN && timingSafeEqual(token, env.ADMIN_API_TOKEN)) {
    return { name: request.headers.get('x-actor') || 'admin', scopes: ['*'] };
  }
  if (env.MUSE_API_TOKEN && timingSafeEqual(token, env.MUSE_API_TOKEN)) {
    return {
      name: 'muse',
      scopes: ['comments:read', 'comments:moderate', 'settings:read', 'settings:write', 'subscribers:read'],
    };
  }
  return null;
}

function requireScope(request, env, scope) {
  const actor = actorFromToken(request, env);
  if (!actor || !(actor.scopes.includes('*') || actor.scopes.includes(scope))) return null;
  return actor;
}

async function audit(env, actor, action, resourceType, resourceId, metadata = {}) {
  await env.DB.prepare(
    'INSERT INTO audit_log (id, actor, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(id('audit'), actor, action, resourceType, resourceId, JSON.stringify(metadata), now()).run();
}

async function idempotent(request, env, actor, action, handler) {
  const key = request.headers.get('idempotency-key');
  if (!key) return handler();
  const existing = await env.DB.prepare('SELECT response_json FROM idempotency_keys WHERE key = ?').bind(key).first();
  if (existing) return json(JSON.parse(existing.response_json), 200);
  const result = await handler();
  if (result.status >= 200 && result.status < 300) {
    const clone = result.clone();
    const body = await clone.json();
    await env.DB.prepare(
      'INSERT OR IGNORE INTO idempotency_keys (key, actor, action, response_json, created_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(key, actor, action, JSON.stringify(body), now()).run();
  }
  return result;
}

async function verifyTurnstile(request, env, token) {
  if (!env.TURNSTILE_SECRET_KEY) return true; // Local/dev only; production must set the secret.
  if (!token) return false;
  const form = new FormData();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.set('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = await response.json();
  return Boolean(data.success);
}

async function notifyCommentCreated(env, comment) {
  if (!env.COMMENT_WEBHOOK_URL || !env.INTERNAL_WEBHOOK_SECRET) return;
  const payload = JSON.stringify({ type: 'comment.created', data: comment, sentAt: now() });
  const { hmacSha256Hex } = await import('./security.js');
  const signature = await hmacSha256Hex(env.INTERNAL_WEBHOOK_SECRET, payload);
  await fetch(env.COMMENT_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': `sha256=${signature}` },
    body: payload,
  }).catch(() => undefined);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        return json({ ok: true, service: 'du-lieu-doi-song-api', time: now() }, 200, cors);
      }

      if (url.pathname === '/api/comments' && request.method === 'GET') {
        const postSlug = url.searchParams.get('postSlug') || '';
        if (!validSlug(postSlug)) return json({ error: 'postSlug không hợp lệ' }, 400, cors);
        const { results } = await env.DB.prepare(
          `SELECT id, post_slug AS postSlug, parent_id AS parentId, author_name AS authorName,
                  body, created_at AS createdAt
           FROM comments WHERE post_slug = ? AND status = 'approved'
           ORDER BY created_at ASC LIMIT 200`,
        ).bind(postSlug).all();
        return json({ comments: results }, 200, cors);
      }

      if (url.pathname === '/api/comments' && request.method === 'POST') {
        return idempotent(request, env, 'public', 'comment.create', async () => {
          const body = await readJson(request);
          const postSlug = cleanText(body.postSlug, 160);
          const authorName = cleanText(body.authorName, 80);
          const authorEmail = cleanText(body.authorEmail, 160).toLowerCase();
          const text = cleanText(body.body, 4000);
          if (!validSlug(postSlug) || !authorName || text.length < 2) return json({ error: 'Thiếu hoặc sai dữ liệu bình luận' }, 400, cors);
          if (authorEmail && !validEmail(authorEmail)) return json({ error: 'Email không hợp lệ' }, 400, cors);
          if (!(await verifyTurnstile(request, env, body.turnstileToken))) return json({ error: 'Kiểm tra chống spam chưa đạt' }, 400, cors);

          const comment = {
            id: id('comment'), postSlug, parentId: body.parentId || null,
            authorName, authorEmail: authorEmail || null, body: text,
            status: 'pending', createdAt: now(),
          };
          const ip = request.headers.get('cf-connecting-ip') || 'local';
          const ipHash = await sha256Hex(`${env.IP_HASH_SALT || 'dev-salt'}:${ip}`);
          await env.DB.prepare(
            `INSERT INTO comments
             (id, post_slug, parent_id, author_name, author_email, body, status, ip_hash, user_agent, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(comment.id, comment.postSlug, comment.parentId, comment.authorName, comment.authorEmail,
            comment.body, comment.status, ipHash, request.headers.get('user-agent') || '', comment.createdAt).run();
          ctx.waitUntil(notifyCommentCreated(env, { ...comment, authorEmail: undefined }));
          return json({ comment: { id: comment.id, status: comment.status } }, 201, cors);
        });
      }

      if (url.pathname === '/api/subscribers' && request.method === 'POST') {
        return idempotent(request, env, 'public', 'subscriber.create', async () => {
          const body = await readJson(request);
          const email = cleanText(body.email, 160).toLowerCase();
          if (!validEmail(email)) return json({ error: 'Email không hợp lệ' }, 400, cors);
          if (!(await verifyTurnstile(request, env, body.turnstileToken))) return json({ error: 'Kiểm tra chống spam chưa đạt' }, 400, cors);
          const tokenHash = await sha256Hex(`${crypto.randomUUID()}:${email}`);
          await env.DB.prepare(
            `INSERT INTO subscribers (id, email, status, source, confirmation_token_hash, created_at)
             VALUES (?, ?, 'pending', ?, ?, ?)
             ON CONFLICT(email) DO UPDATE SET source = excluded.source`,
          ).bind(id('subscriber'), email, cleanText(body.source, 200), tokenHash, now()).run();
          // Production: send double-opt-in email through Resend/Buttondown/etc. Do not expose token here.
          return json({ ok: true, status: 'pending_confirmation' }, 201, cors);
        });
      }

      if (url.pathname === '/api/settings' && request.method === 'GET') {
        const row = await env.DB.prepare("SELECT value_json, updated_at FROM site_settings WHERE key = 'site'").first();
        return json({ settings: row ? JSON.parse(row.value_json) : null, updatedAt: row?.updated_at || null }, 200, cors);
      }

      if (url.pathname === '/api/admin/settings' && request.method === 'PUT') {
        const actor = requireScope(request, env, 'settings:write');
        if (!actor) return json({ error: 'Không có quyền' }, 403, cors);
        return idempotent(request, env, actor.name, 'settings.update', async () => {
          const body = await readJson(request);
          if (!body.settings || typeof body.settings !== 'object') return json({ error: 'Thiếu settings' }, 400, cors);
          await env.DB.prepare(
            `INSERT INTO site_settings (key, value_json, updated_at, updated_by) VALUES ('site', ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
          ).bind(JSON.stringify(body.settings), now(), actor.name).run();
          await audit(env, actor.name, 'settings.update', 'site_settings', 'site', { keys: Object.keys(body.settings) });
          return json({ ok: true, note: 'D1 override saved. Git src/config/site.json remains the static-build source of truth until a sync job commits it.' }, 200, cors);
        });
      }

      if (url.pathname === '/api/admin/comments' && request.method === 'GET') {
        const actor = requireScope(request, env, 'comments:read');
        if (!actor) return json({ error: 'Không có quyền' }, 403, cors);
        const status = url.searchParams.get('status') || 'pending';
        const { results } = await env.DB.prepare(
          `SELECT id, post_slug AS postSlug, author_name AS authorName, author_email AS authorEmail,
                  body, status, created_at AS createdAt
           FROM comments WHERE status = ? ORDER BY created_at DESC LIMIT 200`,
        ).bind(status).all();
        return json({ comments: results }, 200, cors);
      }

      const moderateMatch = url.pathname.match(/^\/api\/admin\/comments\/([^/]+)$/);
      if (moderateMatch && request.method === 'PATCH') {
        const actor = requireScope(request, env, 'comments:moderate');
        if (!actor) return json({ error: 'Không có quyền' }, 403, cors);
        return idempotent(request, env, actor.name, 'comment.moderate', async () => {
          const body = await readJson(request);
          if (!['approved', 'rejected', 'spam', 'pending'].includes(body.status)) return json({ error: 'Trạng thái không hợp lệ' }, 400, cors);
          const result = await env.DB.prepare(
            'UPDATE comments SET status = ?, moderated_at = ?, moderated_by = ? WHERE id = ?',
          ).bind(body.status, now(), actor.name, moderateMatch[1]).run();
          if (!result.meta.changes) return json({ error: 'Không tìm thấy bình luận' }, 404, cors);
          await audit(env, actor.name, 'comment.moderate', 'comment', moderateMatch[1], { status: body.status, note: body.note || '' });
          return json({ ok: true, id: moderateMatch[1], status: body.status }, 200, cors);
        });
      }

      if (url.pathname === '/api/admin/media' && request.method === 'POST') {
        const actor = requireScope(request, env, 'media:write');
        if (!actor) return json({ error: 'Không có quyền' }, 403, cors);
        if (!env.MEDIA) return json({ error: 'R2 chưa được cấu hình' }, 501, cors);
        const form = await request.formData();
        const file = form.get('file');
        if (!file || typeof file === 'string') return json({ error: 'Thiếu file' }, 400, cors);
        if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) return json({ error: 'Chỉ nhận ảnh tối đa 8 MB' }, 400, cors);
        const safeName = file.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
        const key = `uploads/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${safeName}`;
        await env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
        await audit(env, actor.name, 'media.upload', 'media', key, { size: file.size, type: file.type });
        return json({ ok: true, key, url: `/media/${key}` }, 201, cors);
      }

      if (url.pathname.startsWith('/media/') && request.method === 'GET') {
        if (!env.MEDIA) return json({ error: 'R2 chưa được cấu hình' }, 501, cors);
        const key = decodeURIComponent(url.pathname.slice('/media/'.length));
        const object = await env.MEDIA.get(key);
        if (!object) return json({ error: 'Không tìm thấy file' }, 404, cors);
        const headers = new Headers(cors);
        object.writeHttpMetadata(headers);
        headers.set('cache-control', 'public, max-age=31536000, immutable');
        return new Response(object.body, { headers });
      }

      if (url.pathname === '/webhooks/github' && request.method === 'POST') {
        const payload = await request.text();
        const signature = request.headers.get('x-hub-signature-256');
        if (!(await verifyGitHubSignature(env.GITHUB_WEBHOOK_SECRET, payload, signature))) {
          return json({ error: 'Chữ ký webhook không hợp lệ' }, 401, cors);
        }
        const eventType = request.headers.get('x-github-event') || 'unknown';
        const deliveryId = request.headers.get('x-github-delivery') || crypto.randomUUID();
        await env.DB.prepare(
          'INSERT OR IGNORE INTO webhook_events (id, provider, event_type, delivery_id, payload_json, received_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(id('webhook'), 'github', eventType, deliveryId, payload, now()).run();
        if (eventType === 'push' && env.CLOUDFLARE_DEPLOY_HOOK_URL) {
          ctx.waitUntil(fetch(env.CLOUDFLARE_DEPLOY_HOOK_URL, { method: 'POST' }).catch(() => undefined));
        }
        return json({ ok: true, eventType, deliveryId }, 202, cors);
      }

      if (url.pathname === '/webhooks/comment-created' && request.method === 'POST') {
        const payload = await request.text();
        const signature = request.headers.get('x-signature');
        if (!(await verifyGitHubSignature(env.INTERNAL_WEBHOOK_SECRET, payload, signature))) {
          return json({ error: 'Chữ ký webhook không hợp lệ' }, 401, cors);
        }
        const parsed = JSON.parse(payload);
        await env.DB.prepare(
          'INSERT OR IGNORE INTO webhook_events (id, provider, event_type, delivery_id, payload_json, received_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(id('webhook'), 'internal', parsed.type || 'comment.created', parsed.data?.id || crypto.randomUUID(), payload, now()).run();
        return json({ ok: true }, 202, cors);
      }

      return json({ error: 'Không tìm thấy endpoint' }, 404, cors);
    } catch (error) {
      console.error(error);
      return json({ error: 'Lỗi máy chủ', detail: env.ENVIRONMENT === 'development' ? String(error) : undefined }, 500, cors);
    }
  },
};
