import { hmacSha256Hex, sha256Hex, timingSafeEqual, verifyGitHubSignature } from './security.js';
import { classifyComment, formTimingLooksHuman, isAllowedOrigin, validEmail, validSlug } from './policy.js';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
});

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const headers = {
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization,idempotency-key,x-actor',
    'access-control-max-age': '86400',
    'vary': 'Origin',
  };
  if (isAllowedOrigin(origin, env)) headers['access-control-allow-origin'] = origin;
  return headers;
}

function hasAllowedOrigin(request, env) {
  return isAllowedOrigin(request.headers.get('origin') || '', env);
}

function now() { return new Date().toISOString(); }
function id(prefix) { return `${prefix}_${crypto.randomUUID()}`; }
function cleanText(value, max) { return String(value || '').trim().slice(0, max); }

async function readJson(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 16384) throw new Error('payload_too_large');
  const text = await request.text();
  if (text.length > 16384) throw new Error('payload_too_large');
  if (!text) return {};
  return JSON.parse(text);
}

async function ipHash(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  return sha256Hex(`${env.IP_HASH_SALT || 'dev-salt'}:${ip}`);
}

async function checkRateLimit(env, bucket, hash, limits) {
  const nowMs = Date.now();
  for (const { windowMs, max } of limits) {
    const since = new Date(nowMs - windowMs).toISOString();
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM rate_limit_events WHERE bucket = ? AND ip_hash = ? AND created_at >= ?',
    ).bind(bucket, hash, since).first();
    if (Number(row?.count || 0) >= max) return false;
  }
  await env.DB.prepare(
    'INSERT INTO rate_limit_events (id, bucket, ip_hash, created_at) VALUES (?, ?, ?, ?)',
  ).bind(id('rate'), bucket, hash, now()).run();
  // Opportunistic cleanup keeps the table small without a cron trigger.
  await env.DB.prepare('DELETE FROM rate_limit_events WHERE created_at < ?')
    .bind(new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString()).run();
  return true;
}

function antiSpamFieldsOk(body) {
  return !cleanText(body.website, 200) && formTimingLooksHuman(body.formStartedAt);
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

async function idempotent(request, env, actor, action, handler, cors = {}) {
  const rawKey = request.headers.get('idempotency-key');
  if (!rawKey) return handler();
  const key = `${actor}:${action}:${cleanText(rawKey, 160)}`;
  const existing = await env.DB.prepare('SELECT response_json FROM idempotency_keys WHERE key = ?').bind(key).first();
  if (existing) return json(JSON.parse(existing.response_json), 200, cors);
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

async function verifyTurnstile(request, env, token, expectedAction) {
  if (!env.TURNSTILE_SECRET_KEY) return true; // Local/dev only; production must set the secret.
  if (!token) return false;
  const form = new FormData();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.set('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = await response.json();
  const hostname = data.hostname || '';
  const hostnameOk = hostname === 'vuvankhanh.pages.dev' || hostname.endsWith('.vuvankhanh.pages.dev');
  const testingKey = Boolean(data.metadata?.result_with_testing_key);
  const actionOk = testingKey || !expectedAction || data.action === expectedAction;
  return Boolean(data.success && actionOk && (hostnameOk || (testingKey && hostname === 'example.com')));
}

async function notifyCommentCreated(env, comment) {
  if (!env.COMMENT_WEBHOOK_URL || !env.INTERNAL_WEBHOOK_SECRET) return;
  const payload = JSON.stringify({ type: 'comment.created', data: comment, sentAt: now() });
  const signature = await hmacSha256Hex(env.INTERNAL_WEBHOOK_SECRET, payload);
  await fetch(env.COMMENT_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': `sha256=${signature}` },
    body: payload,
  }).catch(() => undefined);
}


function emailProvider(env) {
  if (env.BUTTONDOWN_API_KEY) return 'buttondown';
  if (env.BREVO_API_KEY && env.BREVO_LIST_ID && env.BREVO_DOI_TEMPLATE_ID) return 'brevo';
  return null;
}

async function syncSubscriberToProvider(env, email, source) {
  const provider = emailProvider(env);
  if (!provider) return { provider: null, status: 'not_configured', confirmationEmailSent: false };
  try {
    let response;
    if (provider === 'buttondown') {
      response = await fetch('https://api.buttondown.com/v1/subscribers', {
        method: 'POST',
        headers: {
          authorization: `Token ${env.BUTTONDOWN_API_KEY}`,
          'content-type': 'application/json',
          'x-buttondown-collision-behavior': 'add',
        },
        body: JSON.stringify({
          email_address: email,
          tags: ['goc-viet-vu-van-khanh'],
          metadata: { source: source || 'website' },
        }),
      });
    } else {
      response = await fetch('https://api.brevo.com/v3/contacts/doubleOptinConfirmation', {
        method: 'POST',
        headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          email,
          includeListIds: [Number(env.BREVO_LIST_ID)],
          templateId: Number(env.BREVO_DOI_TEMPLATE_ID),
          redirectionUrl: `${env.SITE_URL || 'https://vuvankhanh.pages.dev'}/?email=confirmed`,
        }),
      });
    }
    if (!response.ok) return { provider, status: `error_${response.status}`, confirmationEmailSent: false };
    return { provider, status: 'pending_confirmation', confirmationEmailSent: true };
  } catch {
    return { provider, status: 'error_network', confirmationEmailSent: false };
  }
}

function htmlPage(title, message, status = 200) {
  return new Response(`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;max-width:640px;margin:10vh auto;padding:24px;line-height:1.6"><h1>${title}</h1><p>${message}</p><p><a href="https://vuvankhanh.pages.dev/">Về Góc viết Vũ Văn Khánh</a></p></body></html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: hasAllowedOrigin(request, env) ? 204 : 403, headers: cors });

    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        return json({ ok: true, service: 'vuvankhanh-api', time: now(), turnstileConfigured: Boolean(env.TURNSTILE_SECRET_KEY), emailProviderConfigured: Boolean(emailProvider(env)) }, 200, cors);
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
        if (!hasAllowedOrigin(request, env)) return json({ error: 'Nguồn gửi không được phép' }, 403, cors);
        return idempotent(request, env, 'public', 'comment.create', async () => {
          const body = await readJson(request);
          const postSlug = cleanText(body.postSlug, 160);
          const authorName = cleanText(body.authorName, 80);
          const authorEmail = cleanText(body.authorEmail, 160).toLowerCase();
          const text = cleanText(body.body, 4000);
          const parentId = cleanText(body.parentId, 120) || null;
          if (!validSlug(postSlug) || authorName.length < 2 || text.length < 2) return json({ error: 'Thiếu hoặc sai dữ liệu bình luận' }, 400, cors);
          if (authorEmail && !validEmail(authorEmail)) return json({ error: 'Email không hợp lệ' }, 400, cors);
          if (!antiSpamFieldsOk(body)) return json({ error: 'Gửi quá nhanh hoặc dữ liệu chống spam không hợp lệ' }, 400, cors);
          if (!(await verifyTurnstile(request, env, body.turnstileToken || body['cf-turnstile-response'], 'comment'))) return json({ error: 'Kiểm tra chống spam chưa đạt' }, 400, cors);
          const hash = await ipHash(request, env);
          if (!(await checkRateLimit(env, 'comment', hash, [
            { windowMs: 10 * 60 * 1000, max: 5 },
            { windowMs: 24 * 60 * 60 * 1000, max: 20 },
          ]))) return json({ error: 'Bạn gửi quá nhiều bình luận. Vui lòng thử lại sau.' }, 429, cors);
          if (parentId) {
            const parent = await env.DB.prepare(
              "SELECT id FROM comments WHERE id = ? AND post_slug = ? AND status = 'approved'",
            ).bind(parentId, postSlug).first();
            if (!parent) return json({ error: 'Bình luận gốc không hợp lệ' }, 400, cors);
          }
          const duplicate = await env.DB.prepare(
            `SELECT id, status FROM comments
             WHERE post_slug = ? AND lower(author_name) = lower(?) AND body = ?
               AND created_at >= ? ORDER BY created_at DESC LIMIT 1`,
          ).bind(postSlug, authorName, text, new Date(Date.now() - 10 * 60 * 1000).toISOString()).first();
          if (duplicate) return json({ comment: { id: duplicate.id, status: duplicate.status }, duplicate: true }, 200, cors);

          const classified = classifyComment({ authorName, body: text });
          const comment = {
            id: id('comment'), postSlug, parentId,
            authorName, authorEmail: authorEmail || null, body: text,
            status: classified.status, moderationReason: classified.reasons.join(',') || null, createdAt: now(),
          };
          await env.DB.prepare(
            `INSERT INTO comments
             (id, post_slug, parent_id, author_name, author_email, body, status, moderation_reason, ip_hash, user_agent, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(comment.id, comment.postSlug, comment.parentId, comment.authorName, comment.authorEmail,
            comment.body, comment.status, comment.moderationReason, hash,
            cleanText(request.headers.get('user-agent'), 300), comment.createdAt).run();
          ctx.waitUntil(notifyCommentCreated(env, { ...comment, authorEmail: undefined }));
          return json({ comment: { id: comment.id, status: comment.status } }, 201, cors);
        }, cors);
      }

      if (url.pathname === '/api/subscribers' && request.method === 'POST') {
        if (!hasAllowedOrigin(request, env)) return json({ error: 'Nguồn gửi không được phép' }, 403, cors);
        return idempotent(request, env, 'public', 'subscriber.create', async () => {
          const body = await readJson(request);
          const email = cleanText(body.email, 160).toLowerCase();
          const source = cleanText(body.source, 200) || '/';
          if (!validEmail(email)) return json({ error: 'Email không hợp lệ' }, 400, cors);
          if (!antiSpamFieldsOk(body)) return json({ error: 'Gửi quá nhanh hoặc dữ liệu chống spam không hợp lệ' }, 400, cors);
          if (!(await verifyTurnstile(request, env, body.turnstileToken || body['cf-turnstile-response'], 'newsletter'))) return json({ error: 'Kiểm tra chống spam chưa đạt' }, 400, cors);
          const hash = await ipHash(request, env);
          if (!(await checkRateLimit(env, 'subscriber', hash, [
            { windowMs: 60 * 60 * 1000, max: 5 },
            { windowMs: 24 * 60 * 60 * 1000, max: 20 },
          ]))) return json({ error: 'Bạn đăng ký quá nhiều lần. Vui lòng thử lại sau.' }, 429, cors);

          const existing = await env.DB.prepare('SELECT id, status FROM subscribers WHERE email = ?').bind(email).first();
          if (existing?.status === 'confirmed') {
            return json({ ok: true, status: 'confirmed', emailConfirmationSent: false, providerConfigured: Boolean(emailProvider(env)) }, 200, cors);
          }
          const confirmationTokenHash = await sha256Hex(crypto.randomUUID() + crypto.randomUUID());
          const unsubscribeTokenHash = await sha256Hex(crypto.randomUUID() + crypto.randomUUID());
          const sync = await syncSubscriberToProvider(env, email, source);
          const timestamp = now();
          await env.DB.prepare(
            `INSERT INTO subscribers
               (id, email, status, source, confirmation_token_hash, unsubscribe_token_hash,
                provider, provider_status, provider_synced_at, created_at, updated_at, unsubscribed_at)
             VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(email) DO UPDATE SET
               status = 'pending', source = excluded.source,
               confirmation_token_hash = excluded.confirmation_token_hash,
               unsubscribe_token_hash = excluded.unsubscribe_token_hash,
               provider = excluded.provider, provider_status = excluded.provider_status,
               provider_synced_at = excluded.provider_synced_at,
               updated_at = excluded.updated_at, unsubscribed_at = NULL`,
          ).bind(id('subscriber'), email, source, confirmationTokenHash, unsubscribeTokenHash,
            sync.provider, sync.status, sync.provider ? timestamp : null, timestamp, timestamp).run();
          return json({
            ok: true,
            status: 'pending_confirmation',
            emailConfirmationSent: sync.confirmationEmailSent,
            providerConfigured: Boolean(sync.provider),
          }, 201, cors);
        }, cors);
      }

      if ((url.pathname === '/api/subscribers/confirm' || url.pathname === '/api/subscribers/unsubscribe')
        && (request.method === 'GET' || request.method === 'POST')) {
        const body = request.method === 'POST' ? await readJson(request).catch(() => ({})) : {};
        const token = cleanText(url.searchParams.get('token') || body.token, 300);
        if (!token) return htmlPage('Liên kết không hợp lệ', 'Liên kết thiếu mã xác thực.', 400);
        const tokenHash = await sha256Hex(token);
        const isConfirm = url.pathname.endsWith('/confirm');
        const column = isConfirm ? 'confirmation_token_hash' : 'unsubscribe_token_hash';
        const row = await env.DB.prepare(`SELECT id, status FROM subscribers WHERE ${column} = ?`).bind(tokenHash).first();
        if (!row) return htmlPage('Liên kết không hợp lệ', 'Liên kết đã hết hạn hoặc không đúng.', 400);
        if (isConfirm) {
          await env.DB.prepare(
            "UPDATE subscribers SET status = 'confirmed', confirmed_at = ?, updated_at = ?, confirmation_token_hash = NULL WHERE id = ?",
          ).bind(now(), now(), row.id).run();
          return htmlPage('Đã xác nhận đăng ký', 'Cảm ơn bạn. Từ nay bạn sẽ nhận thông báo khi có bài mới đáng đọc.');
        }
        await env.DB.prepare(
          "UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ?, unsubscribe_token_hash = NULL WHERE id = ?",
        ).bind(now(), now(), row.id).run();
        return htmlPage('Đã hủy đăng ký', 'Bạn sẽ không còn nhận thông báo bài mới qua email nữa.');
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

      if (url.pathname === '/api/admin/subscribers' && request.method === 'GET') {
        const actor = requireScope(request, env, 'subscribers:read');
        if (!actor) return json({ error: 'Không có quyền' }, 403, cors);
        const status = url.searchParams.get('status') || 'pending';
        if (!['pending', 'confirmed', 'unsubscribed'].includes(status)) return json({ error: 'Trạng thái không hợp lệ' }, 400, cors);
        const { results } = await env.DB.prepare(
          `SELECT id, email, status, source, provider, provider_status AS providerStatus,
                  created_at AS createdAt, updated_at AS updatedAt
           FROM subscribers WHERE status = ? ORDER BY created_at DESC LIMIT 500`,
        ).bind(status).all();
        return json({ subscribers: results }, 200, cors);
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
      if (String(error?.message || error) === 'payload_too_large') return json({ error: 'Dữ liệu gửi quá lớn' }, 413, cors);
      if (error instanceof SyntaxError) return json({ error: 'Dữ liệu JSON không hợp lệ' }, 400, cors);
      console.error(error);
      return json({ error: 'Lỗi máy chủ', detail: env.ENVIRONMENT === 'development' ? String(error) : undefined }, 500, cors);
    }
  },
};
