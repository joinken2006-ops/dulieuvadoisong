import { getCollection } from 'astro:content';
import { categoryBySlug, formatDate, readingMinutes } from '../lib/site';

function plainText(markdown = '') {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function GET() {
  const posts = (await getCollection('posts', ({ data }) => data.status === 'published'))
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

  const index = posts.map((post) => {
    const body = plainText(post.body);
    return {
      title: post.data.title,
      description: post.data.description,
      url: `/posts/${post.id}/`,
      category: categoryBySlug(post.data.category)?.name || post.data.category,
      tags: post.data.tags,
      seriesLabel: post.data.seriesLabel || '',
      date: formatDate(post.data.pubDate),
      readingMinutes: readingMinutes(post.body),
      excerpt: body.slice(0, 420),
      body: body.slice(0, 12000),
    };
  });

  return new Response(JSON.stringify(index), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
