import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SiteStore, parseMarkdown, serializeMarkdown } from '../tools/mcp/core.mjs';
import { hmacSha256Hex, verifyGitHubSignature } from '../worker/src/security.js';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'du-lieu-doi-song-'));
  await mkdir(path.join(root, 'src/content/posts'), { recursive: true });
  await mkdir(path.join(root, 'src/config'), { recursive: true });
  await writeFile(path.join(root, 'src/config/site.json'), JSON.stringify({
    siteName: 'Test', colors: { primary: '#14532d' }, layout: {}, categories: [{ slug: 'dan-so', name: 'Dân số', visible: true, order: 1 }],
  }));
  return new SiteStore(root);
}

test('frontmatter round trip', () => {
  const source = serializeMarkdown({ title: 'Bài thử', status: 'draft', tags: ['a'] }, 'Nội dung');
  const parsed = parseMarkdown(source);
  assert.equal(parsed.data.title, 'Bài thử');
  assert.equal(parsed.body.trim(), 'Nội dung');
});

test('draft approval publish workflow and idempotency', async () => {
  const store = await fixture();
  const created = await store.createDraft({
    slug: 'bai-thu', title: 'Bài thử', description: 'Mô tả', body: 'Nội dung', category: 'dan-so', idempotencyKey: 'create-1',
  });
  const repeated = await store.createDraft({
    slug: 'bai-thu', title: 'Không ghi đè', description: 'Mô tả', body: 'Khác', category: 'dan-so', idempotencyKey: 'create-1',
  });
  assert.deepEqual(repeated, created);
  await assert.rejects(() => store.publishPost('bai-thu', { approvedBy: 'join', confirm: true }), /Không thể chuyển/);
  await store.requestReview('bai-thu');
  await store.approvePost('bai-thu', 'join');
  const published = await store.publishPost('bai-thu', { approvedBy: 'join', confirm: true, idempotencyKey: 'publish-1' });
  assert.equal(published.status, 'published');
});

test('settings validation rejects invalid color', async () => {
  const store = await fixture();
  await assert.rejects(() => store.updateSiteSettings({ colors: { primary: 'green' } }), /#RRGGBB/);
});

test('GitHub webhook HMAC verification', async () => {
  const payload = JSON.stringify({ ref: 'refs/heads/main' });
  const signature = await hmacSha256Hex('secret', payload);
  assert.equal(await verifyGitHubSignature('secret', payload, `sha256=${signature}`), true);
  assert.equal(await verifyGitHubSignature('secret', payload, 'sha256=bad'), false);
});

import { classifyComment, formTimingLooksHuman, isAllowedOrigin } from '../worker/src/policy.js';

test('comment policy approves clean text and holds links for moderation', () => {
  assert.equal(classifyComment({ authorName: 'An', body: 'Tôi đồng ý với lập luận này.' }).status, 'approved');
  assert.equal(classifyComment({ authorName: 'An', body: 'Xem https://example.com nhé' }).status, 'pending');
});

test('CORS origin policy only allows production and Pages previews when enabled', () => {
  const env = { ALLOWED_ORIGINS: 'https://vuvankhanh.pages.dev', ALLOW_PAGES_PREVIEW_ORIGINS: 'true' };
  assert.equal(isAllowedOrigin('https://vuvankhanh.pages.dev', env), true);
  assert.equal(isAllowedOrigin('https://abc123.vuvankhanh.pages.dev', env), true);
  assert.equal(isAllowedOrigin('https://evil.example', env), false);
});

test('form timing rejects instant bot submissions', () => {
  assert.equal(formTimingLooksHuman(1000, 1500), false);
  assert.equal(formTimingLooksHuman(1000, 4000), true);
});

import { canTransitionComment, escapeHtml, moderationListParams, parseCookies } from '../worker/src/moderation.js';

test('moderation status transitions are validated', () => {
  assert.equal(canTransitionComment('pending', 'approved'), true);
  assert.equal(canTransitionComment('approved', 'pending'), true);
  assert.equal(canTransitionComment('pending', 'pending'), false);
  assert.equal(canTransitionComment('pending', 'deleted'), false);
});

test('moderation list params clamp pagination and reject bad status', () => {
  const params = moderationListParams(new URLSearchParams('status=spam&page=0&pageSize=999&q=test'));
  assert.equal(params.status, 'spam');
  assert.equal(params.page, 1);
  assert.equal(params.pageSize, 100);
  assert.equal(moderationListParams(new URLSearchParams('status=bad')).status, null);
});

test('moderation helpers parse cookies and escape HTML', () => {
  assert.equal(parseCookies('a=1; vvk_moderation_session=abc%20def').vvk_moderation_session, 'abc def');
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

import { buildButtondownSubscriberPayload, buttondownErrorStatus } from '../worker/src/buttondown.js';

test('Buttondown payload omits tags by default and requests double opt-in', () => {
  const payload = buildButtondownSubscriberPayload({
    email: 'Reader@Example.com', source: '/', ipAddress: '203.0.113.10',
    referrerUrl: 'https://vuvankhanh.pages.dev/',
  });
  assert.equal(payload.email_address, 'reader@example.com');
  assert.equal(payload.type, 'unactivated');
  assert.equal(payload.ip_address, '203.0.113.10');
  assert.equal('tags' in payload, false);
  assert.deepEqual(buildButtondownSubscriberPayload({
    email: 'reader@example.com', source: '/', tagsEnabled: true,
  }).tags, ['goc-viet-vu-van-khanh']);
});

test('Buttondown error status keeps only a sanitized provider code', () => {
  assert.equal(buttondownErrorStatus(403, { code: 'feature_disabled' }), 'error_403_feature_disabled');
  assert.equal(buttondownErrorStatus(400, { code: 'newsletter_not_accepting_subscribers' }), 'error_400_newsletter_not_accepting_subscribers');
  assert.equal(buttondownErrorStatus(400, { detail: 'private detail' }), 'error_400');
  assert.equal(buttondownErrorStatus(400, {
    code: 'subscriber_blocked',
    firewall_reasons: [{ code: 'ip_blocked' }, 'risky-email', { detail: 'private' }],
  }), 'error_400_subscriber_blocked_ip_blocked_risky_email');
});

import { createButtondownSubscriber } from '../worker/src/buttondown.js';

function fakeButtondownResponse(status, body = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('Buttondown bypass is sent on first request after reserving budget', async () => {
  const calls = [];
  const payload = buildButtondownSubscriberPayload({
    email: 'reader@example.com', source: '/', ipAddress: '203.0.113.10',
    referrerUrl: 'https://vuvankhanh.pages.dev/',
  });
  const result = await createButtondownSubscriber({
    apiKey: 'test-key', payload,
    reserveBypass: async () => true,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return fakeButtondownResponse(201, { type: 'unactivated' });
    },
  });
  assert.deepEqual(result, { status: 'pending_confirmation', confirmationEmailSent: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers['x-buttondown-bypass-firewall'], 'true');
  assert.equal(JSON.parse(calls[0].options.body).type, 'unactivated');
  assert.equal('tags' in JSON.parse(calls[0].options.body), false);
});

test('Buttondown budget exhaustion sends normal request and does not retry when blocked', async () => {
  const calls = [];
  const result = await createButtondownSubscriber({
    apiKey: 'test-key',
    payload: buildButtondownSubscriberPayload({ email: 'reader@example.com', source: '/' }),
    reserveBypass: async () => false,
    fetchImpl: async (url, options) => {
      calls.push(options);
      return fakeButtondownResponse(400, { code: 'subscriber_blocked', firewall_reasons: ['ip_blocked'] });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['x-buttondown-bypass-firewall'], undefined);
  assert.deepEqual(result, {
    status: 'error_400_subscriber_blocked_ip_blocked', confirmationEmailSent: false,
  });
});

test('Buttondown bypass-first failure keeps sanitized detailed code and does not retry', async () => {
  let calls = 0;
  const result = await createButtondownSubscriber({
    apiKey: 'test-key',
    payload: buildButtondownSubscriberPayload({ email: 'reader@example.com', source: '/' }),
    reserveBypass: async () => true,
    fetchImpl: async () => {
      calls += 1;
      return fakeButtondownResponse(429, { code: 'rate_limited', detail: 'private detail' });
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { status: 'error_429_rate_limited_bypass', confirmationEmailSent: false });
});

test('Buttondown reserve failure falls back to normal first request', async () => {
  const calls = [];
  const result = await createButtondownSubscriber({
    apiKey: 'test-key',
    payload: buildButtondownSubscriberPayload({ email: 'reader@example.com', source: '/' }),
    reserveBypass: async () => { throw new Error('db unavailable'); },
    fetchImpl: async (url, options) => {
      calls.push(options);
      return fakeButtondownResponse(403, { code: 'feature_disabled' });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['x-buttondown-bypass-firewall'], undefined);
  assert.equal(result.status, 'error_403_feature_disabled');
});

import { extractYouTubeId, youtubeEmbed, youtubeThumbnail } from '../src/lib/youtube.mjs';

test('YouTube URL parser accepts watch, short, shorts, live, embed and bare ID', () => {
  const id = 'dQw4w9WgXcQ';
  assert.equal(extractYouTubeId(`https://www.youtube.com/watch?v=${id}&t=10s`), id);
  assert.equal(extractYouTubeId(`https://youtu.be/${id}?si=abc`), id);
  assert.equal(extractYouTubeId(`https://www.youtube.com/shorts/${id}`), id);
  assert.equal(extractYouTubeId(`https://www.youtube.com/live/${id}`), id);
  assert.equal(extractYouTubeId(`https://www.youtube-nocookie.com/embed/${id}`), id);
  assert.equal(extractYouTubeId(id), id);
  assert.equal(youtubeEmbed(id), `https://www.youtube-nocookie.com/embed/${id}?rel=0`);
  assert.equal(youtubeThumbnail(id), `https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
});

test('YouTube URL parser rejects other hosts and malformed IDs', () => {
  assert.equal(extractYouTubeId('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractYouTubeId('https://www.youtube.com/watch?v=short'), null);
  assert.equal(extractYouTubeId('https://youtu.be/'), null);
  assert.equal(extractYouTubeId(''), null);
  assert.equal(extractYouTubeId(null), null);
});

import { hasValidMediaLink, isNotebookLmUrl, externalPlatformName, isValidAudioSource } from '../src/lib/media.mjs';

test('media links allow external-only podcast without YouTube', () => {
  assert.equal(hasValidMediaLink({ externalUrl: 'https://notebooklm.link.google/N5oTBrC4y6yU' }), true);
  assert.equal(hasValidMediaLink({ youtubeUrl: '', externalUrl: 'https://open.spotify.com/episode/example' }), true);
  assert.equal(hasValidMediaLink({ youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' }), true);
  assert.equal(hasValidMediaLink({}), false);
  assert.equal(hasValidMediaLink({ youtubeUrl: 'https://example.com/not-youtube' }), false);
  assert.equal(hasValidMediaLink({ externalUrl: 'javascript:alert(1)' }), false);
});

test('NotebookLM links are recognised for platform label and Google note', () => {
  assert.equal(isNotebookLmUrl('https://notebooklm.link.google/N5oTBrC4y6yU'), true);
  assert.equal(externalPlatformName('https://notebooklm.link.google/N5oTBrC4y6yU'), 'Gemini Notebook');
  assert.equal(isNotebookLmUrl('https://open.spotify.com/episode/example'), false);
});

test('direct audio sources allow uploads and https audio links only', () => {
  assert.equal(isValidAudioSource('/uploads/podcast.mp3'), true);
  assert.equal(isValidAudioSource('https://example.com/podcast.m4a'), true);
  assert.equal(isValidAudioSource('/uploads/../secret.mp3'), false);
  assert.equal(isValidAudioSource('javascript:alert(1)'), false);
  assert.equal(hasValidMediaLink({ audioFile: '/uploads/podcast.mp3' }), true);
  assert.equal(hasValidMediaLink({ audioUrl: 'https://example.com/podcast.mp3' }), true);
});
