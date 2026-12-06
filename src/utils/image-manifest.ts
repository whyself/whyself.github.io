import manifestRaw from '../data/image-manifest.json';

export interface ImageManifestEntry {
  width: number;
  height: number;
  avif?: string;
  webp?: string;
  thumbAvif?: string;
  thumbWebp?: string;
}

const manifest = manifestRaw as Record<string, ImageManifestEntry>;

export interface ResolvedImageSources {
  src: string;
  avif?: string;
  webp?: string;
  width?: number;
  height?: number;
}

function normalizeKey(src: string): string {
  if (!src) return '';
  const clean = src.split(/[?#]/)[0];
  if (clean.startsWith('/images/')) return clean;
  const idx = clean.indexOf('/images/');
  return idx >= 0 ? clean.slice(idx) : '';
}

function applyBase(path: string | undefined, base: string): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith('/')) return `${base}${path.slice(1)}`;
  return path;
}

export function resolveOptimizedImage(
  src: string,
  base: string,
  options?: { thumb?: boolean },
): ResolvedImageSources {
  if (!src) return { src: '' };
  const key = normalizeKey(src);
  const entry = key ? manifest[key] : undefined;
  const fallbackSrc = applyBase(src, base) ?? src;

  if (!entry) {
    return { src: fallbackSrc };
  }

  const useThumb = Boolean(options?.thumb);
  const avifPath = useThumb ? (entry.thumbAvif ?? entry.avif) : entry.avif;
  const webpPath = useThumb ? (entry.thumbWebp ?? entry.webp) : entry.webp;

  return {
    src: fallbackSrc,
    avif: applyBase(avifPath, base),
    webp: applyBase(webpPath, base),
    width: entry.width || undefined,
    height: entry.height || undefined,
  };
}
