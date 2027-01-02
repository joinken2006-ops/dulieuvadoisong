import { extractYouTubeId } from './youtube.mjs';

export function hasValidMediaLink({ youtubeUrl = '', externalUrl = '', audioUrl = '', audioFile = '' } = {}) {
  const youtube = String(youtubeUrl || '').trim();
  const external = String(externalUrl || '').trim();
  const audio = String(audioUrl || audioFile || '').trim();
  if (audio && isValidAudioSource(audio)) return true;
  if (youtube && extractYouTubeId(youtube)) return true;
  if (!external) return false;
  try {
    const url = new URL(external);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isNotebookLmUrl(value = '') {
  try {
    const host = new URL(String(value || '')).hostname.toLowerCase();
    return host === 'notebooklm.link.google'
      || host === 'notebooklm.google.com'
      || host.endsWith('.notebooklm.google.com')
      || host === 'notebook.google.com'
      || host.endsWith('.notebook.google.com')
      || host === 'gemini.google.com';
  } catch {
    return false;
  }
}

export function externalPlatformName(value = '') {
  if (isNotebookLmUrl(value)) return 'Gemini Notebook';
  try {
    const host = new URL(String(value || '')).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('spotify.com')) return 'Spotify';
    if (host.includes('apple.com')) return 'Apple Podcasts';
    if (host.includes('soundcloud.com')) return 'SoundCloud';
    return host;
  } catch {
    return 'nền tảng ngoài';
  }
}

export function isValidAudioSource(value = '') {
  const audio = String(value || '').trim();
  if (!audio) return false;
  if (audio.startsWith('/uploads/') && !audio.includes('..')) return true;
  try {
    const url = new URL(audio);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
