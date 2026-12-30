#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { SiteStore } from './core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const store = new SiteStore(root);
const scopes = new Set((process.env.MUSE_MCP_SCOPES || 'posts:read,posts:write,posts:publish,settings:write,comments:read,comments:moderate').split(',').map((item) => item.trim()));

if (!process.env.MUSE_MCP_TOKEN && process.env.ALLOW_LOCAL_UNAUTHENTICATED !== '1') {
  console.error('Refusing to start: set MUSE_MCP_TOKEN, or ALLOW_LOCAL_UNAUTHENTICATED=1 for local development only.');
  process.exit(1);
}

function requireScope(scope) {
  if (!scopes.has('*') && !scopes.has(scope)) throw new Error(`MCP token/session thiếu scope ${scope}`);
}

function result(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

async function api(pathname, options = {}) {
  const base = process.env.SITE_API_BASE_URL;
  if (!base) throw new Error('Chưa cấu hình SITE_API_BASE_URL cho Worker API. MCP local vẫn quản lý bài/cấu hình trong Git.');
  const response = await fetch(`${base.replace(/\/$/, '')}${pathname}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(process.env.MUSE_API_TOKEN ? { authorization: `Bearer ${process.env.MUSE_API_TOKEN}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `API lỗi ${response.status}`);
  return data;
}

const server = new McpServer({ name: 'du-lieu-doi-song', version: '0.1.0' });

server.tool('list_posts', 'Liệt kê bài viết theo trạng thái/chuyên mục/chuỗi.', {
  status: z.enum(['draft', 'in_review', 'approved', 'published']).optional(),
  category: z.string().optional(),
  series: z.string().optional(),
}, async (input) => { requireScope('posts:read'); return result(await store.listPosts(input)); });

server.tool('get_post', 'Đọc một bài viết gồm frontmatter và Markdown body.', {
  slug: z.string(),
}, async ({ slug }) => { requireScope('posts:read'); return result(await store.getPost(slug)); });

server.tool('create_draft', 'Tạo bản nháp mới. Không tự public.', {
  slug: z.string(), title: z.string(), description: z.string(), body: z.string(), category: z.string(),
  author: z.string().optional(), tags: z.array(z.string()).optional(), series: z.string().optional(),
  seriesLabel: z.string().optional(), seriesOrder: z.number().optional(), featured: z.boolean().optional(),
  pubDate: z.string().optional(), idempotencyKey: z.string().optional(),
}, async (input) => { requireScope('posts:write'); return result(await store.createDraft(input, 'muse')); });

server.tool('update_draft', 'Sửa bản nháp/bài chưa public. Sửa bài published cần allowPublishedEdit=true.', {
  slug: z.string(), title: z.string().optional(), description: z.string().optional(), body: z.string().optional(),
  category: z.string().optional(), tags: z.array(z.string()).optional(), series: z.string().optional(),
  seriesLabel: z.string().optional(), seriesOrder: z.number().optional(), featured: z.boolean().optional(),
  allowPublishedEdit: z.boolean().optional(), idempotencyKey: z.string().optional(),
}, async ({ slug, ...patch }) => { requireScope('posts:write'); return result(await store.updateDraft(slug, patch, 'muse')); });

server.tool('request_review', 'Chuyển draft sang in_review để join xem preview và duyệt.', {
  slug: z.string(), note: z.string().optional(),
}, async ({ slug, note }) => { requireScope('posts:write'); return result(await store.requestReview(slug, 'muse', note)); });

server.tool('approve_post', 'Ghi nhận phê duyệt của join. Chỉ gọi sau khi join đã duyệt rõ ràng.', {
  slug: z.string(), approvedBy: z.string(), note: z.string().optional(),
}, async ({ slug, approvedBy, note }) => { requireScope('posts:publish'); return result(await store.approvePost(slug, approvedBy, note)); });

server.tool('publish_post', 'Public bài đã approved. Yêu cầu confirm=true và approvedBy; sau đó vẫn cần commit/deploy.', {
  slug: z.string(), approvedBy: z.string(), confirm: z.literal(true), pubDate: z.string().optional(), idempotencyKey: z.string().optional(),
}, async ({ slug, ...input }) => { requireScope('posts:publish'); return result(await store.publishPost(slug, input, 'muse')); });

server.tool('get_site_settings', 'Đọc cấu hình tên trang, màu sắc, bố cục và chuyên mục.', {}, async () => {
  requireScope('posts:read');
  return result(await store.getSettings());
});

server.tool('update_site_settings', 'Cập nhật cấu hình trang trong src/config/site.json.', {
  settings: z.record(z.any()), idempotencyKey: z.string().optional(),
}, async ({ settings, idempotencyKey }) => {
  requireScope('settings:write');
  return result(await store.updateSiteSettings(settings, 'muse', idempotencyKey));
});

server.tool('list_comments', 'Liệt kê bình luận qua Worker API theo trạng thái.', {
  status: z.enum(['pending', 'approved', 'rejected', 'spam']).default('pending'),
}, async ({ status }) => {
  requireScope('comments:read');
  return result(await api(`/api/admin/comments?status=${encodeURIComponent(status)}`));
});

server.tool('moderate_comment', 'Duyệt/từ chối/đánh dấu spam một bình luận qua Worker API.', {
  commentId: z.string(), status: z.enum(['pending', 'approved', 'rejected', 'spam']),
  note: z.string().optional(), idempotencyKey: z.string().optional(),
}, async ({ commentId, status, note, idempotencyKey }) => {
  requireScope('comments:moderate');
  return result(await api(`/api/admin/comments/${encodeURIComponent(commentId)}`, {
    method: 'PATCH',
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
    body: JSON.stringify({ status, note }),
  }));
});

const transport = new StdioServerTransport();
await server.connect(transport);
