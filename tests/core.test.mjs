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
});
