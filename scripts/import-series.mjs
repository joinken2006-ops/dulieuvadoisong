import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = process.argv[2] || path.resolve(root, '../your_files/chuoi-bai-viet-dao-sau-ti-suat-sinh-thap-viet-nam.md');
const outDir = path.join(root, 'src/content/posts');

const meta = [
  ['bai-mo-dau-viet-nam-chua-giau-da-it-tre', 'Bài mở đầu', 0],
  ['bai-1-nguoi-viet-van-muon-hai-con', 'Bài 1', 1],
  ['bai-2-gia-nha-co-phai-bien-phap-tranh-thai', 'Bài 2', 2],
  ['bai-3-vach-da-sau-thai-san', 'Bài 3', 3],
  ['bai-4-ca-lam-thu-hai-cua-phu-nu', 'Bài 4', 4],
  ['bai-5-hai-trieu-dong-co-mua-noi-mot-dua-tre', 'Bài 5', 5],
  ['bai-6-phap-va-bac-au', 'Bài 6', 6],
  ['bai-7-georgia-va-israel', 'Bài 7', 7],
  ['bai-8-viet-nam-nen-chi-vao-dau', 'Bài 8', 8],
];

function yamlString(value) {
  return JSON.stringify(value.replace(/\s+/g, ' ').trim());
}

function firstParagraph(markdown) {
  const lines = markdown.split('\n');
  const paragraph = [];
  for (const line of lines) {
    const text = line.trim();
    if (!text) {
      if (paragraph.length) break;
      continue;
    }
    if (text.startsWith('#') || text.startsWith('- ') || text.startsWith('>')) continue;
    paragraph.push(text.replace(/\*\*/g, ''));
    if (paragraph.join(' ').length > 220) break;
  }
  const text = paragraph.join(' ');
  return text.length > 260 ? `${text.slice(0, 257).trim()}…` : text;
}

const source = await readFile(sourcePath, 'utf8');
const headingRegex = /^# (Bài mở đầu|Bài [1-8])\.?\s+(.+)$/gm;
const matches = [...source.matchAll(headingRegex)];
if (matches.length !== 9) throw new Error(`Expected 9 article headings, found ${matches.length}`);

await mkdir(outDir, { recursive: true });
for (let i = 0; i < matches.length; i += 1) {
  const match = matches[i];
  const start = match.index + match[0].length;
  const nextHeading = matches[i + 1]?.index ?? source.indexOf('\n# Kết thúc chuỗi bài', start);
  let body = source.slice(start, nextHeading === -1 ? undefined : nextHeading).trim();
  body = body.replace(/\n---\s*$/, '').trim();
  const [slug, label, order] = meta[i];
  const title = match[2].trim().replace(/\.$/, '');
  const description = firstParagraph(body);
  const frontmatter = [
    '---',
    `title: ${yamlString(title)}`,
    `description: ${yamlString(description)}`,
    'pubDate: 2026-12-30',
    'updatedDate: 2026-12-30',
    'author: "join"',
    'category: "dan-so-gia-dinh"',
    'tags: ["tỉ suất sinh", "gia đình", "chính sách công"]',
    'series: "ai-lay-mat-dua-con-thu-hai"',
    `seriesLabel: ${yamlString(label)}`,
    `seriesOrder: ${order}`,
    'status: "published"',
    'featured: true',
    '---',
    '',
  ].join('\n');
  await writeFile(path.join(outDir, `${slug}.md`), `${frontmatter}${body}\n`, 'utf8');
  console.log(`Imported ${label}: ${slug}.md`);
}
