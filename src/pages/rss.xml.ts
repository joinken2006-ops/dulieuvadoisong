import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { siteSettings } from '../lib/site';

export async function GET(context: { site?: URL }) {
  const posts = (await getCollection('posts', ({ data }) => data.status === 'published'))
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
  return rss({
    title: siteSettings.siteName,
    description: siteSettings.slogan,
    site: context.site || 'https://du-lieu-doi-song.pages.dev',
    items: posts.map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.pubDate,
      link: `/posts/${post.id}/`,
      categories: [post.data.category, ...post.data.tags],
    })),
    customData: '<language>vi-vn</language>',
  });
}
