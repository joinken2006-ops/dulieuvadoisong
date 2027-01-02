const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com']);
export function extractYouTubeId(input) {
  if (!input || typeof input !== 'string') return null;
  const raw = input.trim();
  if (ID_RE.test(raw)) return raw;
  let url;
  try { url = new URL(raw.startsWith('http') ? raw : `https://${raw}`); } catch { return null; }
  const host = url.hostname.toLowerCase();
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0];
  else if (HOSTS.has(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const parts = url.pathname.split('/').filter(Boolean);
      if (['shorts','live','embed','v'].includes(parts[0])) id = parts[1];
    }
  }
  return id && ID_RE.test(id) ? id : null;
}
export function youtubeThumbnail(id) { return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; }
export function youtubeEmbed(id) { return `https://www.youtube-nocookie.com/embed/${id}?rel=0`; }
export function youtubeWatch(id) { return `https://www.youtube.com/watch?v=${id}`; }
