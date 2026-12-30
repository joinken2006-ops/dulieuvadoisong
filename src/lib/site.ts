import settings from '../config/site.json';

export type SiteSettings = typeof settings;
export const siteSettings: SiteSettings = settings;
export const visibleCategories = [...settings.categories]
  .filter((category) => category.visible)
  .sort((a, b) => a.order - b.order);

export function categoryBySlug(slug: string) {
  return settings.categories.find((category) => category.slug === slug);
}

export function formatDate(date: Date) {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function readingMinutes(markdown = '') {
  const words = markdown.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}
