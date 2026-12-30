import { getCollection } from 'astro:content';
import { visibleCategories } from './site';

/**
 * Categories are configured in the CMS, but only categories that already
 * have at least one published post should be promoted in navigation,
 * the homepage, the footer, or the sitemap.
 */
export async function getPopulatedCategories() {
  const posts = await getCollection('posts', ({ data }) => data.status === 'published');
  const populated = new Set(posts.map((post) => post.data.category));
  return visibleCategories.filter((category) => populated.has(category.slug));
}
