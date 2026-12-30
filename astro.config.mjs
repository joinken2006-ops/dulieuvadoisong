import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

const site = process.env.SITE_URL || 'https://du-lieu-doi-song.pages.dev';

// Read the small Markdown collection at config time so the sitemap can
// omit empty categories and carry accurate lastmod dates without a
// second content database.
const postsDir = join(process.cwd(), 'src/content/posts');
const postLastmod = new Map();
const categoryLastmod = new Map();
let latestPostLastmod;

for (const filename of readdirSync(postsDir).filter((name) => name.endsWith('.md'))) {
  const source = readFileSync(join(postsDir, filename), 'utf8');
  const frontmatter = source.match(/^---\n([\s\S]*?)\n---/)?.[1] || '';
  const value = (key) => frontmatter.match(new RegExp(`^${key}:\\s*"?([^"\\n]+)"?\\s*$`, 'm'))?.[1]?.trim();
  if (value('status') !== 'published') continue;

  const slug = filename.replace(/\.md$/, '');
  const dateValue = value('updatedDate') || value('pubDate');
  const lastmod = dateValue ? new Date(`${dateValue}T00:00:00+07:00`) : undefined;
  if (!lastmod || Number.isNaN(lastmod.valueOf())) continue;

  postLastmod.set(slug, lastmod);
  if (!latestPostLastmod || lastmod > latestPostLastmod) latestPostLastmod = lastmod;

  const category = value('category');
  if (category && (!categoryLastmod.get(category) || lastmod > categoryLastmod.get(category))) {
    categoryLastmod.set(category, lastmod);
  }
}

const populatedCategories = new Set(categoryLastmod.keys());

function includeInSitemap(page) {
  const { pathname } = new URL(page);
  if (pathname.startsWith('/admin/') || pathname.startsWith('/moderation/')) return false;
  if (pathname === '/search/') return false;
  const category = pathname.match(/^\/categories\/([^/]+)\/$/)?.[1];
  if (category && !populatedCategories.has(category)) return false;
  return true;
}

function addLastmod(item) {
  const { pathname } = new URL(item.url);
  const postSlug = pathname.match(/^\/posts\/([^/]+)\/$/)?.[1];
  const category = pathname.match(/^\/categories\/([^/]+)\/$/)?.[1];

  if (postSlug && postLastmod.has(postSlug)) {
    item.lastmod = postLastmod.get(postSlug).toISOString();
  } else if (category && categoryLastmod.has(category)) {
    item.lastmod = categoryLastmod.get(category).toISOString();
  } else if (latestPostLastmod && ['/', '/series/ai-lay-mat-dua-con-thu-hai/'].includes(pathname)) {
    item.lastmod = latestPostLastmod.toISOString();
  }
  return item;
}

export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'always',
  integrations: [sitemap({ filter: includeInSitemap, serialize: addLastmod })],
  markdown: {
    shikiConfig: { theme: 'github-light' },
  },
});
