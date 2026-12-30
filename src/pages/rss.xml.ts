import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { siteSettings } from '../lib/site';

const escapeXml = (value: string) => value
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&apos;');

export async function GET(context: { site?: URL }) {
  const site = context.site || new URL('https://vuvankhanh.pages.dev');
  const posts = (await getCollection('posts', ({ data }) => data.status === 'published'))
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
  const lastBuildDate = posts.reduce(
    (latest, post) => {
      const updated = post.data.updatedDate || post.data.pubDate;
      return updated > latest ? updated : latest;
    },
    posts[0]?.data.pubDate || new Date(),
  );
  const channelImage = new URL('/og-default.png', site).toString();
  const feedUrl = new URL('/rss.xml', site).toString();

  return rss({
    title: siteSettings.siteName,
    description: siteSettings.slogan,
    site,
    xmlns: {
      atom: 'http://www.w3.org/2005/Atom',
      dc: 'http://purl.org/dc/elements/1.1/',
      media: 'http://search.yahoo.com/mrss/',
    },
    items: posts.map((post) => {
      const image = new URL(post.data.heroImage || `/og/posts/${post.id}.png`, site).toString();
      return {
        title: post.data.title,
        description: post.data.description,
        pubDate: post.data.pubDate,
        link: `/posts/${post.id}/`,
        categories: [post.data.category, ...post.data.tags],
        customData: [
          `<dc:creator>${escapeXml(post.data.author)}</dc:creator>`,
          `<media:content url="${escapeXml(image)}" medium="image" type="image/png" width="1200" height="630" />`,
          `<media:thumbnail url="${escapeXml(image)}" width="1200" height="630" />`,
        ].join(''),
      };
    }),
    customData: [
      '<language>vi-VN</language>',
      `<copyright>© ${lastBuildDate.getFullYear()} ${escapeXml(siteSettings.copyrightHolder)}</copyright>`,
      `<lastBuildDate>${lastBuildDate.toUTCString()}</lastBuildDate>`,
      `<atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
      '<image>',
      `<url>${escapeXml(channelImage)}</url>`,
      `<title>${escapeXml(siteSettings.siteName)}</title>`,
      `<link>${escapeXml(site.toString())}</link>`,
      '<width>1200</width>',
      '<height>630</height>',
      '</image>',
    ].join(''),
  });
}
