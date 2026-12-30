export function GET({ site }: { site?: URL }) {
  const sitemap = new URL('/sitemap-index.xml', site).toString();
  return new Response(`User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /moderation/\nDisallow: /search/\nSitemap: ${sitemap}\n`, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
