import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = join(root, 'assets/share');
const publicRoot = join(root, 'public');

function walk(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

for (const source of walk(sourceRoot).filter((path) => path.endsWith('.b64'))) {
  const relativePath = relative(sourceRoot, source).replace(/\.b64$/, '');
  const target = join(publicRoot, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(readFileSync(source, 'utf8').replace(/\s/g, ''), 'base64'));
}
