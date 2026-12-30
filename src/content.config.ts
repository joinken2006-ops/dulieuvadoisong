import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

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

export const collections = { posts };
