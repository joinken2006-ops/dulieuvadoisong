import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { hasValidMediaLink } from './lib/media.mjs';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    author: z.string().default('Vũ Văn Khánh'),
    category: z.string(),
    tags: z.array(z.string()).default([]),
    series: z.string().optional(),
    seriesLabel: z.string().optional(),
    seriesOrder: z.number().optional(),
    status: z.enum(['draft', 'in_review', 'approved', 'published']).default('draft'),
    featured: z.boolean().default(false),
    heroImage: z.string().optional(),
    canonicalUrl: z.string().url().optional(),
  }),
});

const media = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/media' }),
  schema: z.object({
    title: z.string(),
    type: z.enum(['video', 'podcast']).default('video'),
    youtubeUrl: z.string().optional().default(''),
    externalUrl: z.string().url().optional(),
    audioUrl: z.string().url().optional(),
    audioFile: z.string().optional(),
    description: z.string().default(''),
    pubDate: z.coerce.date(),
    featured: z.boolean().default(false),
    order: z.number().optional(),
    status: z.enum(['draft', 'published']).default('draft'),
  }).refine(hasValidMediaLink, {
    message: 'Cần ít nhất một link YouTube, file/link audio, hoặc link podcast/nền tảng ngoài hợp lệ.',
  }),
});

export const collections = { posts, media };
