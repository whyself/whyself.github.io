import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.join(process.cwd(), 'node_modules', 'katex', 'dist');
const dstDir = path.join(process.cwd(), 'public', 'vendor', 'katex');
const dstFonts = path.join(dstDir, 'fonts');

fs.mkdirSync(dstFonts, { recursive: true });

let css = fs.readFileSync(path.join(srcDir, 'katex.min.css'), 'utf8');
// Strip legacy woff and ttf fallbacks, keep modern woff2 only
css = css.replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, '');
fs.writeFileSync(path.join(dstDir, 'katex.min.css'), css, 'utf8');

let count = 0;
for (const name of fs.readdirSync(path.join(srcDir, 'fonts'))) {
  if (name.endsWith('.woff2')) {
    fs.copyFileSync(path.join(srcDir, 'fonts', name), path.join(dstFonts, name));
    count += 1;
  }
}

console.log(`Synced WOFF2-only KaTeX: ${count} fonts, CSS ${Buffer.byteLength(css)} bytes`);
