import fs from 'node:fs';
import path from 'node:path';

let cachedManifest = null;

function loadManifest() {
  if (cachedManifest) return cachedManifest;
  const manifestPath = path.join(process.cwd(), 'src', 'data', 'image-manifest.json');
  if (!fs.existsSync(manifestPath)) {
    cachedManifest = {};
    return cachedManifest;
  }
  try {
    cachedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    cachedManifest = {};
  }
  return cachedManifest;
}

function normalizeImageKey(src) {
  if (!src || typeof src !== 'string') return '';
  const clean = src.split(/[?#]/)[0];
  if (clean.startsWith('/images/')) return clean;
  const idx = clean.indexOf('/images/');
  return idx >= 0 ? clean.slice(idx) : '';
}

function withBasePrefix(origSrc, key, targetPath) {
  if (!targetPath) return '';
  const idx = origSrc.indexOf(key);
  if (idx > 0) {
    return origSrc.slice(0, idx) + targetPath;
  }
  return targetPath;
}

function upgradeRawImgTag(tag, manifest) {
  const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  if (!srcMatch) return tag;
  const origSrc = srcMatch[1] ?? srcMatch[2] ?? '';
  const key = normalizeImageKey(origSrc);
  const meta = key ? manifest[key] : null;
  if (!meta) return tag;

  let updatedImg = tag;
  if (meta.width && !/\bwidth\s*=/i.test(updatedImg)) {
    updatedImg = updatedImg.replace(/<img\b/i, `<img width="${meta.width}"`);
  }
  if (meta.height && !/\bheight\s*=/i.test(updatedImg)) {
    updatedImg = updatedImg.replace(/<img\b/i, `<img height="${meta.height}"`);
  }
  if (!/\bloading\s*=/i.test(updatedImg)) {
    updatedImg = updatedImg.replace(/<img\b/i, '<img loading="lazy"');
  }
  if (!/\bdecoding\s*=/i.test(updatedImg)) {
    updatedImg = updatedImg.replace(/<img\b/i, '<img decoding="async"');
  }

  const sources = [];
  if (meta.avif) {
    sources.push(`<source srcset="${withBasePrefix(origSrc, key, meta.avif)}" type="image/avif">`);
  }
  if (meta.webp) {
    sources.push(`<source srcset="${withBasePrefix(origSrc, key, meta.webp)}" type="image/webp">`);
  }
  if (sources.length === 0) return updatedImg;
  return `<picture style="display:contents">${sources.join('')}${updatedImg}</picture>`;
}

function transformNode(node, manifest) {
  if (!node || typeof node !== 'object') return;

  if (node.type === 'raw' && typeof node.value === 'string' && node.value.includes('<img')) {
    if (!node.value.includes('<picture')) {
      node.value = node.value.replace(/<img\b[^>]*>/gi, (m) => upgradeRawImgTag(m, manifest));
    }
    return;
  }

  if (!Array.isArray(node.children)) return;

  const isPicture = node.type === 'element' && node.tagName === 'picture';
  for (let i = 0; i < node.children.length; i += 1) {
    const child = node.children[i];
    if (!isPicture && child && child.type === 'element' && child.tagName === 'img') {
      const props = child.properties || (child.properties = {});
      const origSrc = typeof props.src === 'string' ? props.src : '';
      const key = normalizeImageKey(origSrc);
      const meta = key ? manifest[key] : null;
      if (meta) {
        if (meta.width && props.width == null) props.width = meta.width;
        if (meta.height && props.height == null) props.height = meta.height;
        if (props.loading == null) props.loading = 'lazy';
        if (props.decoding == null) props.decoding = 'async';

        const sourceNodes = [];
        if (meta.avif) {
          sourceNodes.push({
            type: 'element',
            tagName: 'source',
            properties: {
              srcSet: withBasePrefix(origSrc, key, meta.avif),
              type: 'image/avif',
            },
            children: [],
          });
        }
        if (meta.webp) {
          sourceNodes.push({
            type: 'element',
            tagName: 'source',
            properties: {
              srcSet: withBasePrefix(origSrc, key, meta.webp),
              type: 'image/webp',
            },
            children: [],
          });
        }

        if (sourceNodes.length > 0) {
          node.children[i] = {
            type: 'element',
            tagName: 'picture',
            properties: { style: 'display:contents' },
            children: [...sourceNodes, child],
          };
          continue;
        }
      }
    }
    transformNode(child, manifest);
  }
}

export function rehypeOptimizeImages() {
  return (tree) => {
    const manifest = loadManifest();
    transformNode(tree, manifest);
  };
}
