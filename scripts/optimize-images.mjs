import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const IMAGES_DIR = path.join(PUBLIC_DIR, 'images');
const POSTS_DIR = path.join(ROOT, 'src', 'content', 'posts');
const MANIFEST_PATH = path.join(ROOT, 'src', 'data', 'image-manifest.json');

const SUPPORTED_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (path.relative(IMAGES_DIR, full).split(path.sep)[0] === 'hero') continue;
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function collectThumbnailPaths() {
  const thumbs = new Set();
  if (!fs.existsSync(POSTS_DIR)) return thumbs;
  for (const name of fs.readdirSync(POSTS_DIR)) {
    if (!name.endsWith('.md')) continue;
    const raw = fs.readFileSync(path.join(POSTS_DIR, name), 'utf8');
    const m = raw.match(/^thumbnail:\s*["']?([^"'\r\n]+)["']?/m);
    if (m && m[1].startsWith('/images/')) {
      thumbs.add(m[1].trim());
    }
  }
  return thumbs;
}

function toWebPath(absPath) {
  return '/' + path.relative(PUBLIC_DIR, absPath).split(path.sep).join('/');
}

async function optimizeImage(filePath, thumbnailPaths) {
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) return null;

  const baseName = path.basename(filePath, ext);
  // Skip already-generated derivative files
  if (baseName.endsWith('-thumb') || baseName.endsWith('-192')) return null;

  const webPath = toWebPath(filePath);
  const origSize = fs.statSync(filePath).size;
  const meta = await sharp(filePath).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;

  const entry = { width, height };
  const dir = path.dirname(filePath);
  let savedBytes = 0;

  // Generate WebP for png/jpg/jpeg
  if (ext !== '.webp') {
    const webpPath = path.join(dir, `${baseName}.webp`);
    const webpBuf = await sharp(filePath)
      .webp({ quality: ext === '.png' ? 86 : 82, effort: 6 })
      .toBuffer();
    if (webpBuf.length < origSize * 0.95) {
      fs.writeFileSync(webpPath, webpBuf);
      entry.webp = toWebPath(webpPath);
      savedBytes = Math.max(savedBytes, origSize - webpBuf.length);
    } else if (fs.existsSync(webpPath)) {
      fs.unlinkSync(webpPath);
    }

    const avifPath = path.join(dir, `${baseName}.avif`);
    const avifBuf = await sharp(filePath)
      .avif({ quality: ext === '.png' ? 66 : 62, effort: 5 })
      .toBuffer();
    const compareBase = entry.webp ? Math.min(origSize, webpBuf.length) : origSize;
    if (avifBuf.length < compareBase * 0.96) {
      fs.writeFileSync(avifPath, avifBuf);
      entry.avif = toWebPath(avifPath);
      savedBytes = Math.max(savedBytes, origSize - avifBuf.length);
    } else if (fs.existsSync(avifPath)) {
      fs.unlinkSync(avifPath);
    }
  } else {
    // Also generate AVIF for existing WebP moments images if smaller
    const avifPath = path.join(dir, `${baseName}.avif`);
    const avifBuf = await sharp(filePath)
      .avif({ quality: 62, effort: 5 })
      .toBuffer();
    if (avifBuf.length < origSize * 0.92) {
      fs.writeFileSync(avifPath, avifBuf);
      entry.avif = toWebPath(avifPath);
      savedBytes = Math.max(savedBytes, origSize - avifBuf.length);
    } else if (fs.existsSync(avifPath)) {
      fs.unlinkSync(avifPath);
    }
  }

  // Generate 480px-wide thumbnail derivatives for post thumbnails
  if (thumbnailPaths.has(webPath) && width > 480) {
    const thumbWebpPath = path.join(dir, `${baseName}-thumb.webp`);
    const thumbAvifPath = path.join(dir, `${baseName}-thumb.avif`);
    const resized = sharp(filePath).resize({ width: 480, withoutEnlargement: true });
    const thumbWebpBuf = await resized.clone().webp({ quality: 82, effort: 6 }).toBuffer();
    const thumbAvifBuf = await resized.clone().avif({ quality: 62, effort: 5 }).toBuffer();
    fs.writeFileSync(thumbWebpPath, thumbWebpBuf);
    fs.writeFileSync(thumbAvifPath, thumbAvifBuf);
    entry.thumbWebp = toWebPath(thumbWebpPath);
    entry.thumbAvif = toWebPath(thumbAvifPath);
  }

  // Generate 192x192 avatar derivatives
  if (webPath === '/images/profile-avatar.jpg') {
    const avatarWebpPath = path.join(dir, 'profile-avatar-192.webp');
    const avatarAvifPath = path.join(dir, 'profile-avatar-192.avif');
    const resized = sharp(filePath).resize(192, 192, { fit: 'cover' });
    const wBuf = await resized.clone().webp({ quality: 84, effort: 6 }).toBuffer();
    const aBuf = await resized.clone().avif({ quality: 66, effort: 5 }).toBuffer();
    fs.writeFileSync(avatarWebpPath, wBuf);
    fs.writeFileSync(avatarAvifPath, aBuf);
    entry.thumbWebp = toWebPath(avatarWebpPath);
    entry.thumbAvif = toWebPath(avatarAvifPath);
  }

  return { webPath, entry, origSize, bestSize: origSize - savedBytes };
}

async function main() {
  const thumbnailPaths = collectThumbnailPaths();
  const files = walkFiles(IMAGES_DIR);
  const manifest = {};
  let totalOrig = 0;
  let totalBest = 0;

  for (const file of files) {
    // Skip generated .avif/.webp if original .png/.jpg exists with same basename
    const ext = path.extname(file).toLowerCase();
    const stem = file.slice(0, -ext.length);
    if ((ext === '.webp' || ext === '.avif') && (fs.existsSync(stem + '.png') || fs.existsSync(stem + '.jpg') || fs.existsSync(stem + '.jpeg'))) {
      continue;
    }
    if (ext === '.avif' && fs.existsSync(stem + '.webp')) {
      continue;
    }
    const res = await optimizeImage(file, thumbnailPaths);
    if (!res) continue;
    manifest[res.webPath] = res.entry;
    totalOrig += res.origSize;
    totalBest += res.bestSize;
  }

  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(sorted, null, 2) + '\n', 'utf8');

  const ratio = totalOrig > 0 ? ((1 - totalBest / totalOrig) * 100).toFixed(1) : '0.0';
  console.log(`Optimized ${Object.keys(sorted).length} images: ${(totalOrig / 1024).toFixed(1)} KB -> ${(totalBest / 1024).toFixed(1)} KB (-${ratio}%)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
