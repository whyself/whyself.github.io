import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const distDir = path.join(process.cwd(), 'dist');
const swPath = path.join(distDir, 'sw.js');

if (!fs.existsSync(swPath)) {
  process.exit(0);
}

const hash = crypto.createHash('sha256');
const indexHtml = path.join(distDir, 'index.html');
if (fs.existsSync(indexHtml)) {
  hash.update(fs.readFileSync(indexHtml));
}

const astroDir = path.join(distDir, '_astro');
if (fs.existsSync(astroDir)) {
  const entries = fs.readdirSync(astroDir).sort();
  hash.update(entries.join('|'));
}

const buildHash = hash.digest('hex').slice(0, 10);
const content = fs.readFileSync(swPath, 'utf8').replace('__SW_BUILD_HASH__', buildHash);
fs.writeFileSync(swPath, content, 'utf8');
console.log(`Stamped dist/sw.js with cache version ${buildHash}`);
