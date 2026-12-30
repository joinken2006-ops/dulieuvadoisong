import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const POST_STATUSES = ['draft', 'in_review', 'approved', 'published'];

export function assertSlug(slug) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug || '')) throw new Error(`Slug không hợp lệ: ${slug}`);
  return slug;
}

function parseValue(raw) {
  const value = raw.trim();
  if (value.startsWith('"') || value.startsWith('[') || value === 'true' || value === 'false' || /^-?\d+(\.\d+)?$/.test(value)) {
    try { return JSON.parse(value); } catch { return value; }
  }
  return value;
}

export function parseMarkdown(source) {
  if (!source.startsWith('---\n')) return { data: {}, body: source };
  const end = source.indexOf('\n---\n', 4);
  if (end === -1) throw new Error('Frontmatter chưa đóng bằng ---');
  const data = {};
  for (const line of source.slice(4, end).split('\n')) {
    if (!line.trim()) continue;
    const index = line.indexOf(':');
    if (index === -1) continue;
    data[line.slice(0, index).trim()] = parseValue(line.slice(index + 1));
  }
  return { data, body: source.slice(end + 5).trimStart() };
}

export function serializeMarkdown(data, body) {
  const order = ['title', 'description', 'pubDate', 'updatedDate', 'author', 'category', 'tags', 'series', 'seriesLabel', 'seriesOrder', 'status', 'featured', 'heroImage', 'canonicalUrl'];
  const keys = [...order.filter((key) => data[key] !== undefined), ...Object.keys(data).filter((key) => !order.includes(key))];
  const lines = keys.map((key) => {
    const value = data[key];
    if (key === 'pubDate' || key === 'updatedDate') return `${key}: ${value}`;
    return `${key}: ${JSON.stringify(value)}`;
  });
  return `---\n${lines.join('\n')}\n---\n${body.trim()}\n`;
}

function today() { return new Date().toISOString().slice(0, 10); }

export class SiteStore {
  constructor(root) {
    this.root = root;
    this.postsDir = path.join(root, 'src/content/posts');
    this.settingsPath = path.join(root, 'src/config/site.json');
    this.dataDir = path.join(root, '.data');
  }

  postPath(slug) { return path.join(this.postsDir, `${assertSlug(slug)}.md`); }

  async audit(actor, action, resource, metadata = {}) {
    await mkdir(this.dataDir, { recursive: true });
    await appendFile(path.join(this.dataDir, 'audit.ndjson'), `${JSON.stringify({
      at: new Date().toISOString(), actor, action, resource, metadata,
    })}\n`, 'utf8');
  }

  async idempotent(key, actor, action, handler) {
    if (!key) return handler();
    await mkdir(this.dataDir, { recursive: true });
    const file = path.join(this.dataDir, 'idempotency.json');
    let records = {};
    try { records = JSON.parse(await readFile(file, 'utf8')); } catch { records = {}; }
    if (records[key]) return records[key].result;
    const result = await handler();
    records[key] = { actor, action, at: new Date().toISOString(), result };
    await writeFile(file, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
    return result;
  }

  async listPosts({ status, category, series } = {}) {
    const files = (await readdir(this.postsDir)).filter((file) => file.endsWith('.md'));
    const posts = [];
    for (const file of files) {
      const slug = file.replace(/\.md$/, '');
      const parsed = parseMarkdown(await readFile(path.join(this.postsDir, file), 'utf8'));
      if (status && parsed.data.status !== status) continue;
      if (category && parsed.data.category !== category) continue;
      if (series && parsed.data.series !== series) continue;
      posts.push({ slug, ...parsed.data, wordCount: parsed.body.trim().split(/\s+/).filter(Boolean).length });
    }
    return posts.sort((a, b) => (a.seriesOrder ?? 99) - (b.seriesOrder ?? 99) || String(b.pubDate).localeCompare(String(a.pubDate)));
  }

  async getPost(slug) {
    const source = await readFile(this.postPath(slug), 'utf8');
    const parsed = parseMarkdown(source);
    return { slug, ...parsed.data, body: parsed.body };
  }

  async createDraft(input, actor = 'muse') {
    return this.idempotent(input.idempotencyKey, actor, 'create_draft', async () => {
      assertSlug(input.slug);
      const file = this.postPath(input.slug);
      try {
        await readFile(file, 'utf8');
        throw new Error(`Bài ${input.slug} đã tồn tại; dùng update_draft thay vì ghi đè.`);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      const data = {
        title: input.title,
        description: input.description,
        pubDate: input.pubDate || today(),
        updatedDate: today(),
        author: input.author || 'join',
        category: input.category,
        tags: input.tags || [],
        series: input.series,
        seriesLabel: input.seriesLabel,
        seriesOrder: input.seriesOrder,
        status: 'draft',
        featured: Boolean(input.featured),
      };
      Object.keys(data).forEach((key) => data[key] === undefined && delete data[key]);
      await mkdir(this.postsDir, { recursive: true });
      await writeFile(file, serializeMarkdown(data, input.body), 'utf8');
      await this.audit(actor, 'create_draft', input.slug, { title: input.title });
      return { slug: input.slug, status: 'draft', previewPath: `/posts/${input.slug}/`, note: 'Draft chưa public. Cần request_review → approve_post → publish_post.' };
    });
  }

  async updateDraft(slug, patch, actor = 'muse') {
    return this.idempotent(patch.idempotencyKey, actor, 'update_draft', async () => {
      const current = await this.getPost(slug);
      if (current.status === 'published' && !patch.allowPublishedEdit) {
        throw new Error('Bài đã published. Đặt allowPublishedEdit=true và ghi rõ lý do nếu thật sự muốn sửa bản public.');
      }
      const { body, idempotencyKey, allowPublishedEdit, status, ...fields } = patch;
      const data = { ...current, ...fields, updatedDate: today() };
      delete data.slug;
      delete data.body;
      await writeFile(this.postPath(slug), serializeMarkdown(data, body ?? current.body), 'utf8');
      await this.audit(actor, 'update_draft', slug, { fields: Object.keys(fields), bodyChanged: body !== undefined });
      return { slug, status: data.status, updatedDate: data.updatedDate };
    });
  }

  async transition(slug, from, to, actor, metadata = {}) {
    const current = await this.getPost(slug);
    if (current.status !== from) throw new Error(`Không thể chuyển ${slug} từ ${current.status} sang ${to}; trạng thái yêu cầu là ${from}.`);
    const data = { ...current, status: to, updatedDate: today() };
    delete data.slug;
    delete data.body;
    if (to === 'published') data.pubDate = metadata.pubDate || data.pubDate || today();
    await writeFile(this.postPath(slug), serializeMarkdown(data, current.body), 'utf8');
    await this.audit(actor, `post.${to}`, slug, metadata);
    return { slug, status: to, pubDate: data.pubDate };
  }

  async requestReview(slug, actor = 'muse', note = '') {
    return this.transition(slug, 'draft', 'in_review', actor, { note });
  }

  async approvePost(slug, approvedBy, note = '') {
    if (!approvedBy) throw new Error('Thiếu approvedBy. Muse không tự phê duyệt thay join.');
    return this.transition(slug, 'in_review', 'approved', approvedBy, { approvedBy, note });
  }

  async publishPost(slug, { approvedBy, confirm, pubDate, idempotencyKey } = {}, actor = 'muse') {
    return this.idempotent(idempotencyKey, actor, 'publish_post', async () => {
      if (confirm !== true) throw new Error('publish_post yêu cầu confirm=true sau khi join đã duyệt.');
      if (!approvedBy) throw new Error('publish_post yêu cầu approvedBy.');
      return this.transition(slug, 'approved', 'published', actor, { approvedBy, pubDate });
    });
  }

  async getSettings() {
    return JSON.parse(await readFile(this.settingsPath, 'utf8'));
  }

  async updateSiteSettings(patch, actor = 'muse', idempotencyKey) {
    return this.idempotent(idempotencyKey, actor, 'update_site_settings', async () => {
      const current = await this.getSettings();
      const next = {
        ...current,
        ...patch,
        colors: { ...current.colors, ...(patch.colors || {}) },
        layout: { ...current.layout, ...(patch.layout || {}) },
        categories: patch.categories || current.categories,
      };
      for (const [key, value] of Object.entries(next.colors)) {
        if (!/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error(`Màu ${key} phải ở dạng #RRGGBB`);
      }
      const slugs = new Set();
      for (const category of next.categories) {
        assertSlug(category.slug);
        if (slugs.has(category.slug)) throw new Error(`Trùng slug chuyên mục: ${category.slug}`);
        slugs.add(category.slug);
      }
      await writeFile(this.settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      await this.audit(actor, 'update_site_settings', 'site', { keys: Object.keys(patch) });
      return { ok: true, settings: next, note: 'Cần build/deploy lại để trang tĩnh nhận cấu hình mới.' };
    });
  }
}
