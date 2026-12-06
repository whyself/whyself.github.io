export {};

interface SearchItem {
  title: string;
  href: string;
  tags?: string[];
  excerpt?: string;
}

interface MomentImage {
  src: string;
  alt: string;
  avif?: string;
  webp?: string;
  width?: number;
  height?: number;
}

interface ArchiveCard {
  kind: 'post' | 'moment';
  id: string;
  title?: string;
  href?: string;
  listDate?: string;
  wordCount?: string;
  excerpt?: string;
  text?: string;
  tags?: string[];
  thumbnail?: string;
  thumbnailAvif?: string;
  thumbnailWebp?: string;
  images?: MomentImage[];
}

interface ParsedPage {
  finalUrl: string;
  title: string;
  canonical: string;
  htmlAstroAttrs: Array<[string, string]>;
  bodyClass: string;
  bodyAstroAttrs: Array<[string, string]>;
  stylesheets: string[];
  inlineStyles: string[];
  heroTitle: string;
  heroOverlay: boolean;
  pageRootHtml: string;
  pageKind: string;
  skipOnMobile: boolean;
}

interface NavMetric {
  from: string;
  to: string;
  cacheHit: boolean;
  totalMs: number;
  swapMs: number;
}

declare global {
  interface Window {
    __BLOG_RUNTIME_READY__?: boolean;
    __BLOG_NAV_METRICS__?: NavMetric[];
    __BLOG_NAVIGATE__?: (url: string, opts?: { push?: boolean }) => Promise<void>;
  }
}

const COPY_ICON =
  '<svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><rect x="8.2" y="7.2" width="10.5" height="12" rx="1.8" stroke="currentColor" stroke-width="1.8"></rect><path d="M5.3 15.3H4.8a1.8 1.8 0 0 1-1.8-1.8V4.8A1.8 1.8 0 0 1 4.8 3h8.7a1.8 1.8 0 0 1 1.8 1.8v.5" stroke="currentColor" stroke-linecap="round" stroke-width="1.8"></path></svg>';
const CHECK_ICON =
  '<svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="m5 12 4.2 4.2L19 6.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path></svg>';
const ERROR_ICON =
  '<svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"></circle><path d="M12 7.5v5.3M12 16h.01" stroke="currentColor" stroke-linecap="round" stroke-width="1.8"></path></svg>';
const LINK_ICON =
  '<svg aria-hidden="true" class="w-4 h-4" fill="none" viewBox="0 0 24 24"><path d="m10 14 4-4M8.5 16.5l-1.6 1.6a3.3 3.3 0 1 1-4.7-4.7L5 10.6M15.5 7.5l1.6-1.6a3.3 3.3 0 1 1 4.7 4.7L19 13.4" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"></path></svg>';

const pageCache = new Map<string, ParsedPage>();
const inflightFetches = new Map<string, Promise<ParsedPage | null>>();
const preloadedStylesheets = new Set<string>();
const archiveDataCache = new Map<string, ArchiveCard[]>();
const scrollPositions = new Map<string, number>();

let searchIndexCache: Array<SearchItem & { searchable: string }> | null = null;
let searchIndexPromise: Promise<Array<SearchItem & { searchable: string }>> | null = null;
let pageAbortController: AbortController | null = null;
let navSeq = 0;
let activeLightbox: HTMLElement | null = null;

function getSiteBase(): string {
  const fromMeta = document.querySelector('meta[name="site-base"]')?.getAttribute('content');
  if (fromMeta) return fromMeta;
  return document.documentElement.dataset.base || '/';
}

function isSaveData(): boolean {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g');
}

function normalizeUrl(rawHref: string): string | null {
  try {
    const url = new URL(rawHref, window.location.href);
    if (url.origin !== window.location.origin) return null;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

function isSpaNavigableUrl(rawHref: string): boolean {
  try {
    const url = new URL(rawHref, window.location.href);
    if (url.origin !== window.location.origin) return false;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const p = url.pathname.toLowerCase();
    if (
      p.endsWith('.xml') ||
      p.endsWith('.json') ||
      p.endsWith('.txt') ||
      p.endsWith('.pdf') ||
      p.endsWith('.png') ||
      p.endsWith('.jpg') ||
      p.endsWith('.jpeg') ||
      p.endsWith('.webp') ||
      p.endsWith('.avif') ||
      p.endsWith('.svg') ||
      p.endsWith('.ico') ||
      p.endsWith('.woff2') ||
      p.endsWith('.css') ||
      p.endsWith('.js') ||
      p.endsWith('.webmanifest')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function extractAstroAttrs(el: Element | null): Array<[string, string]> {
  if (!el) return [];
  const out: Array<[string, string]> = [];
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith('data-astro-cid-')) {
      out.push([attr.name, attr.value]);
    }
  }
  return out;
}

function syncAstroAttrs(el: Element, nextAttrs: Array<[string, string]>): void {
  const nextSet = new Set(nextAttrs.map(([name]) => name));
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith('data-astro-cid-') && !nextSet.has(attr.name)) {
      el.removeAttribute(attr.name);
    }
  }
  for (const [name, value] of nextAttrs) {
    el.setAttribute(name, value);
  }
}

function preloadStylesheet(href: string): void {
  if (!href || preloadedStylesheets.has(href)) return;
  const exists = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(
    (link) => (link as HTMLLinkElement).href === href,
  );
  if (exists) {
    preloadedStylesheets.add(href);
    return;
  }
  preloadedStylesheets.add(href);
  const link = document.createElement('link');
  link.rel = 'preload';
  link.as = 'style';
  link.href = href;
  document.head.appendChild(link);
}

function parseDocumentHtml(html: string, finalUrl: string): ParsedPage | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const pageRoot = doc.getElementById('spa-page-root');
  if (!pageRoot) return null;

  const heroSection = doc.querySelector('[data-hero]');
  const stylesheets = Array.from(doc.querySelectorAll('head link[rel="stylesheet"]'))
    .map((el) => {
      const raw = el.getAttribute('href') || '';
      if (!raw) return '';
      try {
        return new URL(raw, finalUrl).href;
      } catch {
        return raw;
      }
    })
    .filter(Boolean);

  const inlineStyles = Array.from(doc.querySelectorAll('head style'))
    .map((el) => el.textContent || '')
    .filter((text) => text.trim().length > 0 && !text.includes('.font-load-hidden') && !text.includes('::view-transition-old(root)'));

  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || finalUrl;

  return {
    finalUrl,
    title: doc.title || document.title,
    canonical,
    htmlAstroAttrs: extractAstroAttrs(doc.documentElement),
    bodyClass: doc.body?.className || '',
    bodyAstroAttrs: extractAstroAttrs(doc.body),
    stylesheets,
    inlineStyles,
    heroTitle: heroSection?.getAttribute('data-hero-title') || '',
    heroOverlay: heroSection?.getAttribute('data-hero-overlay') === 'true',
    pageRootHtml: pageRoot.innerHTML,
    pageKind: pageRoot.getAttribute('data-page-kind') || '',
    skipOnMobile: pageRoot.getAttribute('data-viewport-skip-mobile') === 'true',
  };
}

async function fetchAndCachePage(rawHref: string, priority: 'high' | 'low' = 'low'): Promise<ParsedPage | null> {
  const key = normalizeUrl(rawHref);
  if (!key || !isSpaNavigableUrl(key)) return null;

  const existing = pageCache.get(key);
  if (existing) return existing;

  const inflight = inflightFetches.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<ParsedPage | null> => {
    try {
      const fetchOpts: RequestInit & { priority?: string } = {
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
      };
      if (priority) fetchOpts.priority = priority;
      const response = await fetch(key, fetchOpts);
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) return null;
      const html = await response.text();
      const parsed = parseDocumentHtml(html, response.url || key);
      if (!parsed) return null;
      pageCache.set(key, parsed);
      const finalKey = normalizeUrl(parsed.finalUrl);
      if (finalKey) pageCache.set(finalKey, parsed);
      // Warm target CSS immediately so swap is zero-wait
      for (const cssHref of parsed.stylesheets) {
        preloadStylesheet(cssHref);
      }
      return parsed;
    } catch {
      return null;
    } finally {
      inflightFetches.delete(key);
    }
  })();

  inflightFetches.set(key, promise);
  return promise;
}

async function ensureStylesheetsLoaded(stylesheets: string[]): Promise<void> {
  const existingHrefs = new Set(
    Array.from(document.querySelectorAll('head link[rel="stylesheet"]')).map(
      (link) => (link as HTMLLinkElement).href,
    ),
  );
  const toLoad = stylesheets.filter((href) => !existingHrefs.has(href));
  if (toLoad.length === 0) return;

  await Promise.all(
    toLoad.map(
      (href) =>
        new Promise<void>((resolve) => {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          link.addEventListener('load', () => resolve(), { once: true });
          link.addEventListener('error', () => resolve(), { once: true });
          document.head.appendChild(link);
        }),
    ),
  );
}

function syncInlineStyles(inlineStyles: string[]): void {
  const existingTexts = new Set(
    Array.from(document.querySelectorAll('head style')).map((s) => (s.textContent || '').trim()),
  );
  for (const cssText of inlineStyles) {
    const trimmed = cssText.trim();
    if (!trimmed || existingTexts.has(trimmed)) continue;
    const styleEl = document.createElement('style');
    styleEl.dataset.spaInjected = 'true';
    styleEl.textContent = cssText;
    document.head.appendChild(styleEl);
    existingTexts.add(trimmed);
  }
}

/* ============================================================
   HERO LAYER MANAGEMENT (Zero-flicker persistent hero)
   ============================================================ */
const heroActivated = { light: false, dark: false };

function revealHeroLayer(layer: Element | null, immediate: boolean): void {
  if (!layer) return;
  const img = layer.querySelector('img');
  const lqip = layer.querySelector('[data-hero-lqip]');
  if (img) {
    if (immediate) img.classList.add('transition-none');
    img.classList.remove('opacity-0');
    img.classList.add('opacity-100');
    if (immediate) {
      window.requestAnimationFrame(() => img.classList.remove('transition-none'));
    }
  }
  if (lqip) {
    if (immediate) lqip.classList.add('transition-none');
    lqip.classList.remove('opacity-100');
    lqip.classList.add('opacity-0');
  }
}

function activateHeroLayer(theme: 'light' | 'dark'): void {
  const heroRoot = document.querySelector('[data-hero]');
  if (!heroRoot) return;
  const layer = heroRoot.querySelector(`[data-hero-layer="${theme}"]`);
  if (!layer) return;

  const img = layer.querySelector('img');
  if (!img) return;

  if (heroActivated[theme] || img.dataset.heroActivated === 'true') {
    heroActivated[theme] = true;
    if (img.complete && img.naturalWidth > 1) revealHeroLayer(layer, true);
    return;
  }

  heroActivated[theme] = true;
  img.dataset.heroActivated = 'true';

  const sources = Array.from(layer.querySelectorAll('source'));
  const markReady = (immediate = false) => {
    if ((img.currentSrc && !img.currentSrc.startsWith('data:image/gif')) || img.naturalWidth > 1) {
      revealHeroLayer(layer, immediate);
    }
  };

  img.addEventListener('load', () => markReady(false), { once: true });
  for (const source of sources) {
    if (source.dataset.srcset) source.srcset = source.dataset.srcset;
  }
  if (img.dataset.src) img.src = img.dataset.src;
  if (img.complete) markReady(true);
}

function updatePersistentHero(title: string, profileOverlay: boolean): void {
  const heroRoot = document.querySelector('[data-hero]');
  if (!heroRoot) return;

  heroRoot.setAttribute('data-hero-title', title);
  heroRoot.setAttribute('data-hero-overlay', profileOverlay ? 'true' : 'false');

  const lightPicture = heroRoot.querySelector('[data-hero-picture="light"]');
  if (lightPicture) {
    lightPicture.classList.toggle('block', profileOverlay);
    lightPicture.classList.toggle('h-[var(--mobile-hero-h)]', profileOverlay);
    lightPicture.classList.toggle('lg:h-auto', profileOverlay);
  }

  const mainImg = heroRoot.querySelector('#hero-main-image');
  if (mainImg) {
    mainImg.classList.toggle('h-full', profileOverlay);
    mainImg.classList.toggle('object-cover', profileOverlay);
    mainImg.classList.toggle('lg:h-auto', profileOverlay);
    mainImg.classList.toggle('h-auto', !profileOverlay);
  }

  const wash = heroRoot.querySelector('[data-hero-profile-wash]');
  if (wash) {
    wash.classList.toggle('hidden', !profileOverlay);
  }

  const heading = heroRoot.querySelector('[data-hero-heading]');
  if (heading) {
    if (title) {
      heading.textContent = title;
      heading.classList.remove('hidden');
    } else {
      heading.textContent = '';
      heading.classList.add('hidden');
    }
  }
}

function initHeroPersistence(): void {
  const getTheme = (): 'light' | 'dark' => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  const currentTheme = getTheme();
  activateHeroLayer(currentTheme);

  const preloadAlternate = () => {
    if (isSaveData()) return;
    const alt = getTheme() === 'dark' ? 'light' : 'dark';
    activateHeroLayer(alt);
  };

  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(preloadAlternate, { timeout: 2500 });
  } else {
    globalThis.setTimeout(preloadAlternate, 1800);
  }

  document.addEventListener('themechange', () => {
    activateHeroLayer(getTheme());
  });
}

/* ============================================================
   PERSISTENT TOP ACTIONS (Theme Switch + Instant Search)
   ============================================================ */
async function loadSearchIndex(): Promise<Array<SearchItem & { searchable: string }>> {
  if (searchIndexCache) return searchIndexCache;
  if (searchIndexPromise) return searchIndexPromise;

  const topActionsRoot = document.getElementById('top-actions-root');
  const url = topActionsRoot?.getAttribute('data-search-index-url') || `${getSiteBase()}search-index.json`;

  searchIndexPromise = (async () => {
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) return [];
      const data = (await response.json()) as SearchItem[];
      const indexed = (Array.isArray(data) ? data : []).map((item) => ({
        ...item,
        searchable: `${item.title} ${(item.tags || []).join(' ')} ${item.excerpt || ''}`.toLowerCase(),
      }));
      searchIndexCache = indexed;
      return indexed;
    } catch {
      return [];
    } finally {
      searchIndexPromise = null;
    }
  })();

  return searchIndexPromise;
}

function initTopActions(): void {
  const topActionsRoot = document.getElementById('top-actions-root');
  const headerSearchToggle = document.getElementById('header-search-toggle');
  const headerSearchPanel = document.getElementById('header-search-panel');
  const headerSearchInput = document.getElementById('header-search-input') as HTMLInputElement | null;
  const headerSearchResults = document.getElementById('header-search-results');
  const headerThemeToggle = document.getElementById('header-theme-toggle');

  if (!topActionsRoot || !headerSearchToggle || !headerSearchPanel || !headerSearchInput || !headerSearchResults) return;
  if (topActionsRoot.dataset.bound === 'true') return;
  topActionsRoot.dataset.bound = 'true';

  const applyTheme = (theme: 'light' | 'dark') => {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.dataset.theme = theme;
    if (headerThemeToggle) {
      headerThemeToggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      headerThemeToggle.setAttribute('aria-checked', theme === 'dark' ? 'true' : 'false');
    }
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1a1a1a' : '#ffffff');
    document.querySelector('meta[name="msapplication-TileColor"]')?.setAttribute('content', theme === 'dark' ? '#1a1a1a' : '#ffffff');
    document.dispatchEvent(new Event('themechange'));
  };

  const getCurrentTheme = (): 'light' | 'dark' => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  applyTheme(getCurrentTheme());

  const animateThemeChange = (nextTheme: 'light' | 'dark', event?: MouseEvent) => {
    const persistTheme = () => {
      try {
        localStorage.setItem('theme', nextTheme);
      } catch {
        // ignore storage failures
      }
    };

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const docAny = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
    };
    if (!docAny.startViewTransition || reduceMotion || document.visibilityState !== 'visible') {
      applyTheme(nextTheme);
      persistTheme();
      return;
    }

    const x = event?.clientX ?? window.innerWidth - 48;
    const y = event?.clientY ?? 48;
    const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const transition = docAny.startViewTransition(() => applyTheme(nextTheme));
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 520,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {});
    transition.finished.finally(persistTheme);
  };

  headerThemeToggle?.addEventListener('pointerenter', () => {
    const alt = getCurrentTheme() === 'dark' ? 'light' : 'dark';
    activateHeroLayer(alt);
  });

  headerThemeToggle?.addEventListener('click', (event) => {
    const nextTheme = getCurrentTheme() === 'dark' ? 'light' : 'dark';
    animateThemeChange(nextTheme, event);
  });

  const MIN_SEARCH_CHARS = 1;
  const MAX_SEARCH_RESULTS = 8;
  const searchState: { matches: Array<SearchItem & { searchable: string }>; activeIndex: number } = {
    matches: [],
    activeIndex: -1,
  };
  headerSearchPanel.dataset.open = 'false';

  const hideSearchResults = () => {
    headerSearchResults.classList.add('opacity-0', 'pointer-events-none', '-translate-y-2');
    headerSearchResults.classList.remove('opacity-100', 'translate-y-0');
    headerSearchResults.innerHTML = '';
    searchState.matches = [];
    searchState.activeIndex = -1;
  };

  const showSearchResults = () => {
    headerSearchResults.classList.remove('opacity-0', 'pointer-events-none', '-translate-y-2');
    headerSearchResults.classList.add('opacity-100', 'translate-y-0');
  };

  const isSearchPanelOpen = () => headerSearchPanel.dataset.open === 'true';

  const openSearchPanel = () => {
    if (isSearchPanelOpen()) return;
    headerSearchPanel.classList.remove('hidden');
    window.requestAnimationFrame(() => {
      headerSearchPanel.dataset.open = 'true';
      headerSearchPanel.classList.remove('opacity-0', 'pointer-events-none', 'translate-x-2');
      headerSearchPanel.classList.add('opacity-100', 'translate-x-0');
    });
  };

  const closeSearchPanel = () => {
    headerSearchPanel.dataset.open = 'false';
    headerSearchPanel.classList.add('opacity-0', 'pointer-events-none', 'translate-x-2');
    headerSearchPanel.classList.remove('opacity-100', 'translate-x-0');
    hideSearchResults();
    window.setTimeout(() => {
      if (!isSearchPanelOpen()) headerSearchPanel.classList.add('hidden');
    }, 200);
  };

  const navigateFromSearch = (href: string) => {
    closeSearchPanel();
    headerSearchInput.value = '';
    void navigateTo(href);
  };

  const renderSearchResults = () => {
    if (!searchState.matches.length) {
      headerSearchResults.innerHTML = '<div class="px-3 py-2 text-sm text-zinc-500">No matching posts</div>';
      showSearchResults();
      return;
    }

    const itemsHtml = searchState.matches
      .map((item, index) => {
        const active = index === searchState.activeIndex;
        const className = active
          ? 'w-full text-left px-3 py-2 bg-zinc-100 border-b border-zinc-100 last:border-b-0'
          : 'w-full text-left px-3 py-2 hover:bg-zinc-50 border-b border-zinc-100 last:border-b-0';
        return `<button class="${className}" data-search-index="${index}" type="button">
            <div class="text-sm font-semibold text-zinc-900 truncate">${escapeHtml(item.title)}</div>
            <div class="text-[11px] text-zinc-500 truncate">${escapeHtml((item.tags || []).join(' · '))}</div>
          </button>`;
      })
      .join('');

    headerSearchResults.innerHTML = itemsHtml;
    showSearchResults();

    Array.from(headerSearchResults.querySelectorAll('[data-search-index]')).forEach((btn) => {
      const idx = Number(btn.getAttribute('data-search-index'));
      const target = searchState.matches[idx];
      if (target?.href) {
        btn.addEventListener('pointerenter', () => void fetchAndCachePage(target.href, 'high'), { once: true });
      }
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        if (target?.href) navigateFromSearch(target.href);
      });
    });
  };

  const updateSearchMatches = async () => {
    const query = headerSearchInput.value.trim().toLowerCase();
    if (query.length < MIN_SEARCH_CHARS) {
      hideSearchResults();
      return;
    }
    openSearchPanel();
    const indexedSource = await loadSearchIndex();
    const latestQuery = headerSearchInput.value.trim().toLowerCase();
    if (latestQuery.length < MIN_SEARCH_CHARS) {
      hideSearchResults();
      return;
    }
    searchState.matches = indexedSource
      .filter((item) => item.searchable.includes(latestQuery))
      .slice(0, MAX_SEARCH_RESULTS);
    searchState.activeIndex = searchState.matches.length ? 0 : -1;
    renderSearchResults();
    if (searchState.matches[0]?.href) {
      void fetchAndCachePage(searchState.matches[0].href, 'high');
    }
  };

  headerSearchToggle.addEventListener('pointerenter', () => void loadSearchIndex(), { once: true });
  headerSearchToggle.addEventListener('click', () => {
    if (isSearchPanelOpen()) {
      closeSearchPanel();
    } else {
      void loadSearchIndex();
      openSearchPanel();
      headerSearchInput.focus();
      void updateSearchMatches();
    }
  });

  headerSearchInput.addEventListener('input', () => void updateSearchMatches());
  headerSearchInput.addEventListener('focus', () => void updateSearchMatches());
  headerSearchInput.addEventListener('blur', () => {
    window.setTimeout(hideSearchResults, 120);
  });

  headerSearchInput.addEventListener('keydown', (event) => {
    if (!searchState.matches.length) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSearchPanel();
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      searchState.activeIndex = (searchState.activeIndex + 1) % searchState.matches.length;
      renderSearchResults();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      searchState.activeIndex = (searchState.activeIndex - 1 + searchState.matches.length) % searchState.matches.length;
      renderSearchResults();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      const idx = searchState.activeIndex >= 0 ? searchState.activeIndex : 0;
      const target = searchState.matches[idx];
      if (target?.href) navigateFromSearch(target.href);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      closeSearchPanel();
    }
  });

  document.addEventListener('mousedown', (event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (
      headerSearchPanel.contains(target) ||
      headerSearchInput.contains(target) ||
      headerSearchResults.contains(target) ||
      headerSearchToggle.contains(target)
    ) {
      return;
    }
    if (isSearchPanelOpen()) closeSearchPanel();
  });
}

/* ============================================================
   ARCHIVE PAGE (Tag Filtering + Instant Client Paging)
   ============================================================ */
function renderPostCardHtml(item: ArchiveCard): string {
  const tags = item.tags || [];
  const tagsMarkup = tags
    .map(
      (tag) =>
        `<span class="whitespace-nowrap shrink-0 px-4 py-1.5 border border-surface-container-highest text-[9px] font-bold uppercase tracking-widest rounded-full text-on-surface-variant">${escapeHtml(tag)}</span>`,
    )
    .join('');
  const tagsRow = tags.length ? `<div class="flex flex-wrap items-center gap-2 pt-1">${tagsMarkup}</div>` : '';
  const title = escapeHtml(item.title || '');
  const detailHref = escapeHtml(item.href || '#');
  const excerpt = escapeHtml(item.excerpt || '');
  const listDate = escapeHtml(item.listDate || '');
  const wordCount = escapeHtml(item.wordCount || '');
  const tagData = escapeHtml(tags.join('||'));
  const thumbnail = escapeHtml(item.thumbnail || '');
  const thumbAvif = item.thumbnailAvif ? `<source srcset="${escapeHtml(item.thumbnailAvif)}" type="image/avif" />` : '';
  const thumbWebp = item.thumbnailWebp ? `<source srcset="${escapeHtml(item.thumbnailWebp)}" type="image/webp" />` : '';

  const metaMarkup = `<div class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span class="font-label text-[10px] uppercase tracking-[0.2em] text-outline">${listDate}</span>
        <span class="w-1 h-1 bg-outline-variant rounded-full"></span>
        <span class="font-label text-[10px] uppercase tracking-[0.2em] text-outline">${wordCount}</span>
      </div>`;

  if (thumbnail) {
    return `<article class="group cursor-pointer" data-post-card="" data-tags="${tagData}">
  <div class="space-y-4">
    <div class="flex flex-col md:flex-row lg:flex-col xl:flex-row md:items-start lg:items-stretch xl:items-start gap-6 xl:gap-8">
      <div class="min-w-0 flex-1 space-y-4 order-2 md:order-1 lg:order-2 xl:order-1">
        ${metaMarkup}
        <h3 class="font-headline font-bold text-2xl md:text-3xl tracking-tight text-on-surface group-hover:underline underline-offset-8 transition-all">
          <a href="${detailHref}" class="hover:opacity-80 transition-opacity">${title}</a>
        </h3>
        <p class="serif-text text-on-surface-variant text-lg leading-relaxed max-w-2xl">${excerpt}</p>
      </div>
      <div class="w-full md:w-48 lg:w-full xl:w-48 h-48 bg-surface-container shrink-0 order-1 md:order-2 lg:order-1 xl:order-2 overflow-hidden">
        <picture class="block w-full h-full">
          ${thumbAvif}${thumbWebp}<img alt="${title}" class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" decoding="async" height="192" loading="lazy" src="${thumbnail}" width="192"/>
        </picture>
      </div>
    </div>
    ${tagsRow}
  </div>
</article>`;
  }

  return `<article class="group cursor-pointer" data-post-card="" data-tags="${tagData}">
  <div class="space-y-4">
    <div class="min-w-0 space-y-4">
      ${metaMarkup}
      <h3 class="font-headline font-bold text-2xl md:text-3xl tracking-tight text-on-surface group-hover:underline underline-offset-8 transition-all">
        <a href="${detailHref}">${title}</a>
      </h3>
      <p class="serif-text text-on-surface-variant text-lg leading-relaxed max-w-2xl">${excerpt}</p>
    </div>
    ${tagsRow}
  </div>
</article>`;
}

function renderMomentImages(images: MomentImage[]): string {
  if (!images.length) return '';
  const count = images.length;
  const gridClass = count === 1 ? 'grid-cols-1' : count === 2 || count === 4 ? 'grid-cols-2' : 'grid-cols-3';
  const aspectClass = count === 1 ? 'aspect-[16/10]' : count === 2 || count === 4 ? 'aspect-[4/3]' : 'aspect-square';
  const imagesMarkup = images
    .map((image) => {
      const avif = image.avif ? `<source srcset="${escapeHtml(image.avif)}" type="image/avif" />` : '';
      const webp = image.webp ? `<source srcset="${escapeHtml(image.webp)}" type="image/webp" />` : '';
      const wAttr = image.width ? ` width="${image.width}"` : '';
      const hAttr = image.height ? ` height="${image.height}"` : '';
      return `<figure class="relative overflow-hidden rounded-sm bg-surface-container ${aspectClass}">
        <picture class="block w-full h-full">${avif}${webp}<img alt="${escapeHtml(image.alt || '')}" class="w-full h-full object-cover" decoding="async" loading="lazy"${wAttr}${hAttr} src="${escapeHtml(image.src || '')}"/></picture>
      </figure>`;
    })
    .join('');
  return `<div class="mt-6 grid max-w-3xl gap-2 ${gridClass}">${imagesMarkup}</div>`;
}

function renderMomentCardHtml(item: ArchiveCard): string {
  const tags = item.tags || [];
  const tagsMarkup = tags
    .map(
      (tag) =>
        `<span class="whitespace-nowrap shrink-0 px-4 py-1.5 border border-surface-container-highest text-[9px] font-bold uppercase tracking-widest rounded-full text-on-surface-variant">${escapeHtml(tag)}</span>`,
    )
    .join('');
  const text = escapeHtml(item.text || '');
  const listDate = escapeHtml(item.listDate || '');
  const tagData = escapeHtml(tags.join('||'));
  const textHtml = text
    ? `<p class="serif-text mt-3 text-lg leading-relaxed text-on-surface-variant max-w-2xl whitespace-pre-line">${text}</p>`
    : '';
  const tagsHtml = tags.length ? `<div class="flex flex-wrap gap-2 pt-5">${tagsMarkup}</div>` : '';

  return `<article class="group" data-moment-card="" data-tags="${tagData}" data-list-date="${listDate}">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
    <span class="font-label text-[10px] uppercase tracking-[0.2em] text-outline">${listDate}</span>
  </div>
  ${textHtml}
  ${renderMomentImages(item.images || [])}
  ${tagsHtml}
</article>`;
}

function initArchivePage(signal: AbortSignal): void {
  const cardsRoot = document.getElementById('post-list-top');
  const tagContainer = document.getElementById('tag-filters');
  const paginationNav = document.querySelector('[data-pagination-nav]');
  if (!cardsRoot || !tagContainer || !paginationNav) return;

  const pageNumbersRoot = paginationNav.parentElement?.querySelector('[data-page-number-list]');
  const prevLink = paginationNav.querySelector('[data-page-prev]');
  const nextLink = paginationNav.querySelector('[data-page-next]');
  if (!(prevLink instanceof HTMLAnchorElement) || !(nextLink instanceof HTMLAnchorElement) || !(pageNumbersRoot instanceof HTMLElement)) {
    return;
  }

  const tagSelectedClass =
    'whitespace-nowrap px-5 py-2.5 bg-primary text-on-primary text-[10px] font-bold uppercase tracking-[0.15em] rounded-full shadow-sm';
  const tagUnselectedClass =
    'whitespace-nowrap px-5 py-2.5 border border-surface-container-highest text-on-surface-variant hover:border-primary hover:text-primary transition-all text-[10px] font-bold uppercase tracking-[0.15em] rounded-full';

  const routeRoot = paginationNav.getAttribute('data-route-root') || '/';
  const archiveDataUrl = paginationNav.getAttribute('data-archive-data-url') || '';
  const pageSize = Number(paginationNav.getAttribute('data-page-size') || '10');
  const initialPage = Number(paginationNav.getAttribute('data-initial-page') || '1');
  const state: { tag: string; page: number; loaded: boolean; items: ArchiveCard[] } = {
    tag: 'all',
    page: Math.max(1, initialPage),
    loaded: false,
    items: [],
  };

  const pageHref = (page: number) => (page <= 1 ? routeRoot : `${routeRoot}page/${page}/`);
  const normalizeTagKey = (tag: string) => String(tag || '').trim().toLowerCase();

  const loadArchiveItems = async (): Promise<ArchiveCard[]> => {
    if (state.loaded) return state.items;
    if (!archiveDataUrl) return state.items;
    const cached = archiveDataCache.get(archiveDataUrl);
    if (cached) {
      state.items = cached;
      state.loaded = true;
      return state.items;
    }
    try {
      const response = await fetch(archiveDataUrl, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as ArchiveCard[];
      if (Array.isArray(payload)) {
        archiveDataCache.set(archiveDataUrl, payload);
        state.items = payload;
      }
      state.loaded = true;
    } catch {
      state.loaded = true;
    }
    return state.items;
  };

  const getFilteredItems = () =>
    state.items.filter(
      (item) => state.tag === 'all' || (item.tags || []).some((tag) => normalizeTagKey(tag) === state.tag),
    );

  const getTotalPages = (filteredItems: ArchiveCard[]) => Math.max(1, Math.ceil(filteredItems.length / pageSize));

  const updatePager = (totalPages: number) => {
    const atFirst = state.page <= 1;
    const atLast = state.page >= totalPages;
    const setNavState = (el: HTMLAnchorElement, disabled: boolean, page: number) => {
      el.href = pageHref(page);
      el.classList.toggle('opacity-40', disabled);
      el.classList.toggle('cursor-not-allowed', disabled);
      el.classList.toggle('pointer-events-none', disabled);
    };

    setNavState(prevLink, atFirst, atFirst ? 1 : state.page - 1);
    setNavState(nextLink, atLast, atLast ? totalPages : state.page + 1);

    pageNumbersRoot.innerHTML = '';
    for (let page = 1; page <= totalPages; page += 1) {
      if (page === state.page) {
        const active = document.createElement('span');
        active.className = 'text-primary border-b border-primary';
        active.textContent = String(page).padStart(2, '0');
        pageNumbersRoot.appendChild(active);
        continue;
      }
      const link = document.createElement('a');
      link.className = 'text-outline hover:text-primary transition-colors';
      link.href = pageHref(page);
      link.textContent = String(page).padStart(2, '0');
      link.addEventListener(
        'click',
        (event) => {
          if (!state.loaded) return;
          event.preventDefault();
          event.stopPropagation();
          state.page = page;
          applyFilters();
        },
        { signal },
      );
      pageNumbersRoot.appendChild(link);
    }
  };

  const renderTagButtons = () => {
    const tagMap = new Map<string, string>();
    state.items.forEach((item) =>
      (item.tags || []).forEach((tag) => {
        const key = normalizeTagKey(tag);
        if (key && !tagMap.has(key)) tagMap.set(key, String(tag).trim());
      }),
    );
    const tags = Array.from(tagMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
    if (state.tag !== 'all' && !tagMap.has(state.tag)) state.tag = 'all';
    tagContainer.innerHTML = '';

    const buildTagButton = (label: string, value: string, active: boolean) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.tagFilter = value;
      btn.className = active ? tagSelectedClass : tagUnselectedClass;
      btn.textContent = label;
      return btn;
    };

    tagContainer.appendChild(buildTagButton('All', 'all', state.tag === 'all'));
    tags.forEach(([key, label]) => tagContainer.appendChild(buildTagButton(label, key, state.tag === key)));
  };

  const applyFilters = () => {
    const filteredItems = getFilteredItems();
    const totalPages = getTotalPages(filteredItems);
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;

    const start = (state.page - 1) * pageSize;
    const pageItems = filteredItems.slice(start, start + pageSize);
    cardsRoot.innerHTML = pageItems
      .map((item) => (item.kind === 'moment' ? renderMomentCardHtml(item) : renderPostCardHtml(item)))
      .join('');

    renderTagButtons();
    updatePager(totalPages);
    observeLinksForPrefetch(cardsRoot);
  };

  // Event delegation works seamlessly with SSR-rendered tag buttons
  tagContainer.addEventListener(
    'click',
    async (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const btn = target.closest('[data-tag-filter]');
      if (!(btn instanceof HTMLElement)) return;
      const value = btn.dataset.tagFilter || 'all';
      state.tag = value;
      state.page = 1;
      await loadArchiveItems();
      applyFilters();
    },
    { signal },
  );

  // Warm archive JSON when hovering tags so filter click is 0ms
  tagContainer.addEventListener('pointerenter', () => void loadArchiveItems(), { signal, once: true });

  prevLink.addEventListener(
    'click',
    (event) => {
      if (!state.loaded) return;
      event.preventDefault();
      event.stopPropagation();
      if (state.page <= 1) return;
      state.page -= 1;
      applyFilters();
    },
    { signal },
  );

  nextLink.addEventListener(
    'click',
    (event) => {
      if (!state.loaded) return;
      event.preventDefault();
      event.stopPropagation();
      const totalPages = getTotalPages(getFilteredItems());
      if (state.page >= totalPages) return;
      state.page += 1;
      applyFilters();
    },
    { signal },
  );
}

/* ============================================================
   CODE BLOCK ENHANCER (Copy / Wrap / Smooth Collapse)
   ============================================================ */
function initCodeBlocks(signal: AbortSignal): void {
  const shells = Array.from(document.querySelectorAll('.article-body .code-block-shell'));
  if (!shells.length) return;

  const collapseListeners = new WeakMap<HTMLElement, (ev: TransitionEvent) => void>();

  const readRawCode = (shell: HTMLElement) => {
    const stored = shell.getAttribute('data-raw-code');
    if (stored !== null) return stored;
    const lines = Array.from(shell.querySelectorAll('.cb-lc'));
    if (lines.length > 0) return lines.map((node) => node.textContent || '').join('\n');
    return shell.querySelector('pre code')?.textContent || '';
  };

  const setCollapsedState = (shell: HTMLElement, collapse: boolean) => {
    const body = shell.querySelector('.code-block-body');
    const toggle = shell.querySelector('.code-block-toggle');
    if (!(body instanceof HTMLElement)) return;

    const prevListener = collapseListeners.get(body);
    if (prevListener) {
      body.removeEventListener('transitionend', prevListener);
      collapseListeners.delete(body);
    }

    const updateButtonState = (isCollapsed: boolean) => {
      if (toggle instanceof HTMLButtonElement) {
        toggle.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
        toggle.setAttribute('aria-label', isCollapsed ? 'Expand code block' : 'Collapse code block');
        toggle.title = isCollapsed ? 'Expand code block' : 'Collapse code block';
      }
    };

    if (collapse) {
      if (shell.classList.contains('is-collapsed')) return;
      const currentHeight = body.scrollHeight;
      body.style.maxHeight = `${currentHeight}px`;
      void body.offsetHeight;
      shell.classList.add('is-collapsed');
      body.style.maxHeight = '';
      updateButtonState(true);
    } else {
      if (!shell.classList.contains('is-collapsed')) return;
      const collapsedHeight = body.getBoundingClientRect().height;
      body.style.maxHeight = `${collapsedHeight}px`;
      shell.classList.remove('is-collapsed');
      const targetHeight = body.scrollHeight;
      void body.offsetHeight;
      body.style.maxHeight = `${targetHeight}px`;
      updateButtonState(false);

      const onEnd = (event: TransitionEvent) => {
        if (event.propertyName !== 'max-height') return;
        if (!shell.classList.contains('is-collapsed')) {
          body.style.maxHeight = 'none';
        }
        body.removeEventListener('transitionend', onEnd);
        collapseListeners.delete(body);
      };
      collapseListeners.set(body, onEnd);
      body.addEventListener('transitionend', onEnd, { signal });
    }
  };

  shells.forEach((shell) => {
    if (!(shell instanceof HTMLElement) || shell.dataset.cbReady === 'true') return;
    shell.dataset.cbReady = 'true';

    const copyBtn = shell.querySelector('.code-block-copy');
    if (copyBtn instanceof HTMLButtonElement) {
      let resetTimer = 0;
      copyBtn.addEventListener(
        'click',
        async () => {
          window.clearTimeout(resetTimer);
          try {
            if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
            await navigator.clipboard.writeText(readRawCode(shell));
            copyBtn.innerHTML = CHECK_ICON;
            copyBtn.classList.add('is-copied');
            copyBtn.classList.remove('is-error');
          } catch {
            copyBtn.innerHTML = ERROR_ICON;
            copyBtn.classList.remove('is-copied');
          }
          resetTimer = window.setTimeout(() => {
            copyBtn.innerHTML = COPY_ICON;
            copyBtn.classList.remove('is-copied');
          }, 1400);
        },
        { signal },
      );
    }

    const wrapBtn = shell.querySelector('.code-block-wrap');
    if (wrapBtn instanceof HTMLButtonElement) {
      wrapBtn.addEventListener(
        'click',
        () => {
          const nextWrapped = !shell.classList.contains('is-wrapped');
          shell.classList.toggle('is-wrapped', nextWrapped);
          wrapBtn.classList.toggle('is-active', nextWrapped);
          wrapBtn.setAttribute('aria-pressed', nextWrapped ? 'true' : 'false');
          const body = shell.querySelector('.code-block-body');
          if (body instanceof HTMLElement && !shell.classList.contains('is-collapsed')) {
            body.style.maxHeight = 'none';
          }
        },
        { signal },
      );
    }

    const toggleBtn = shell.querySelector('.code-block-toggle');
    if (toggleBtn instanceof HTMLButtonElement) {
      toggleBtn.addEventListener(
        'click',
        () => {
          const isCollapsed = shell.classList.contains('is-collapsed');
          setCollapsedState(shell, !isCollapsed);
        },
        { signal },
      );
    }

    const fadeArea = shell.querySelector('.code-block-fade');
    if (fadeArea instanceof HTMLElement) {
      fadeArea.addEventListener(
        'click',
        () => {
          if (shell.classList.contains('is-collapsed')) {
            setCollapsedState(shell, false);
          }
        },
        { signal },
      );
    }
  });
}

/* ============================================================
   ARTICLE PAGE (Lightbox + Share Copy + rAF-throttled TOC)
   ============================================================ */
function initArticlePage(signal: AbortSignal): void {
  const articleBody = document.querySelector('.article-body');
  const shareCopyButton = document.querySelector('[data-share-copy-link]');
  const shareCopyIcon = document.querySelector('[data-share-copy-icon]');
  const tocLinks = Array.from(document.querySelectorAll('[data-toc-link]'));

  if (!articleBody && !shareCopyButton && !tocLinks.length) return;

  // Mark previewable images
  if (articleBody) {
    const imgs = Array.from(articleBody.querySelectorAll('img'));
    imgs.forEach((img) => {
      if (!(img instanceof HTMLImageElement)) return;
      if (!img.getAttribute('loading')) img.loading = 'lazy';
      img.decoding = 'async';
      img.setAttribute('data-previewable', 'true');
    });

    // Clean up any previous lightbox
    if (activeLightbox) {
      activeLightbox.remove();
      activeLightbox = null;
    }

    const lightbox = document.createElement('div');
    lightbox.className = 'image-lightbox';
    lightbox.setAttribute('aria-hidden', 'true');
    const stage = document.createElement('div');
    stage.className = 'image-lightbox__stage';
    const lightboxImage = document.createElement('img');
    lightboxImage.className = 'image-lightbox__image';
    lightboxImage.alt = '';
    stage.appendChild(lightboxImage);
    lightbox.appendChild(stage);
    document.body.appendChild(lightbox);
    activeLightbox = lightbox;

    const openPreview = (img: HTMLImageElement) => {
      const src = img.currentSrc || img.src;
      if (!src) return;
      lightboxImage.src = src;
      lightboxImage.alt = img.alt || '';
      lightbox.classList.add('is-open');
      lightbox.setAttribute('aria-hidden', 'false');
    };

    const closePreview = () => {
      lightbox.classList.remove('is-open');
      lightbox.setAttribute('aria-hidden', 'true');
      lightboxImage.removeAttribute('src');
      lightboxImage.alt = '';
    };

    articleBody.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const candidate = target instanceof HTMLImageElement ? target : target.closest('img');
        if (!(candidate instanceof HTMLImageElement)) return;
        if (candidate.getAttribute('data-previewable') !== 'true') return;
        openPreview(candidate);
      },
      { signal },
    );

    lightbox.addEventListener(
      'click',
      (event) => {
        if (!(event.target instanceof Element)) return;
        if (event.target === lightboxImage || lightboxImage.contains(event.target)) return;
        closePreview();
      },
      { signal },
    );

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && lightbox.classList.contains('is-open')) {
          closePreview();
        }
      },
      { signal },
    );

    signal.addEventListener(
      'abort',
      () => {
        lightbox.remove();
        if (activeLightbox === lightbox) activeLightbox = null;
      },
      { once: true },
    );
  }

  if (shareCopyButton) {
    shareCopyButton.addEventListener(
      'click',
      async () => {
        const setIcon = (html: string) => {
          if (shareCopyIcon) shareCopyIcon.innerHTML = html;
        };
        const resetLater = () => window.setTimeout(() => setIcon(LINK_ICON), 1200);
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
          await navigator.clipboard.writeText(window.location.href);
          setIcon(CHECK_ICON);
          resetLater();
        } catch {
          setIcon(ERROR_ICON);
          resetLater();
        }
      },
      { signal },
    );
  }

  if (tocLinks.length > 0) {
    const tocMap = new Map<HTMLElement, Element>();
    tocLinks.forEach((link) => {
      const slug = link.getAttribute('data-toc-slug');
      if (!slug) return;
      const target = document.getElementById(slug);
      if (target) tocMap.set(target, link);
    });

    const headingEntries = Array.from(tocMap.keys());
    let activeLinkRef: Element | null = null;

    const setActiveTocLink = (activeLink: Element | null) => {
      if (activeLink === activeLinkRef) return;
      activeLinkRef = activeLink;
      tocLinks.forEach((link) => {
        const isActive = link === activeLink;
        link.classList.toggle('text-primary', isActive);
        link.classList.toggle('border-primary', isActive);
        link.classList.toggle('font-semibold', isActive);
        link.classList.toggle('text-on-surface-variant', !isActive);
        link.classList.toggle('border-transparent', !isActive);
      });
    };

    const pickActiveHeading = () => {
      const current =
        headingEntries.find((heading) => heading.getBoundingClientRect().bottom > 0) ??
        headingEntries[headingEntries.length - 1] ??
        null;
      setActiveTocLink(current ? (tocMap.get(current) ?? null) : null);
    };

    let rafPending = false;
    const schedulePick = () => {
      if (rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(() => {
        rafPending = false;
        pickActiveHeading();
      });
    };

    pickActiveHeading();

    const observer = new IntersectionObserver(schedulePick, {
      root: null,
      rootMargin: '0px',
      threshold: [0, 0.01, 1],
    });
    headingEntries.forEach((h) => observer.observe(h));

    window.addEventListener('scroll', schedulePick, { passive: true, signal });
    window.addEventListener('resize', schedulePick, { passive: true, signal });
    window.addEventListener('hashchange', schedulePick, { signal });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
}

/* ============================================================
   SCROLL-TOP BUTTON (rAF-throttled)
   ============================================================ */
function initScrollTopButton(signal: AbortSignal): void {
  const button = document.querySelector('[data-scroll-top]');
  if (!button) return;

  const threshold = Number(button.getAttribute('data-threshold') || '320');
  const appearOffset = Number(button.getAttribute('data-appear-offset') || '180');
  const initialOffsetRatio = 0.22;
  const scrollDuration = 520;
  const directionDelta = 4;
  let activeAnimation = 0;
  let lastScrollY = window.scrollY;
  let footerEl: Element | null = null;
  let contentStartEl: Element | null = null;

  const getEntryScrollTop = () => {
    contentStartEl = contentStartEl || document.querySelector('[data-content-start]');
    if (!contentStartEl) return 0;
    const contentTop = contentStartEl.getBoundingClientRect().top + window.scrollY;
    return Math.max(0, Math.round(contentTop - window.innerHeight * initialOffsetRatio));
  };

  const isFooterInView = () => {
    footerEl = footerEl || document.querySelector('footer');
    if (!footerEl) return false;
    const rect = footerEl.getBoundingClientRect();
    return rect.top < window.innerHeight && rect.bottom > 0;
  };

  const syncVisibility = () => {
    const y = window.scrollY;
    const delta = y - lastScrollY;
    lastScrollY = y;

    if (isFooterInView()) {
      button.classList.remove('is-visible');
      return;
    }

    contentStartEl = contentStartEl || document.querySelector('[data-content-start]');
    const showAt = contentStartEl ? getEntryScrollTop() + appearOffset : threshold;
    if (y <= showAt) {
      button.classList.remove('is-visible');
      return;
    }
    if (delta < -directionDelta) {
      button.classList.add('is-visible');
    } else if (delta > directionDelta) {
      button.classList.remove('is-visible');
    }
  };

  let rafScheduled = false;
  const onScroll = () => {
    if (rafScheduled) return;
    rafScheduled = true;
    window.requestAnimationFrame(() => {
      rafScheduled = false;
      syncVisibility();
    });
  };

  const animateScrollTo = (targetTop: number) => {
    const startTop = window.scrollY;
    const delta = targetTop - startTop;
    activeAnimation += 1;
    const animationId = activeAnimation;

    if (Math.abs(delta) <= 2) {
      window.scrollTo({ top: targetTop, behavior: 'auto' });
      return;
    }

    const startTs = performance.now();
    const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const tick = (now: number) => {
      if (animationId !== activeAnimation) return;
      const progress = Math.min(1, (now - startTs) / scrollDuration);
      const eased = easeInOutCubic(progress);
      window.scrollTo({ top: startTop + delta * eased, behavior: 'auto' });
      if (progress < 1) {
        window.requestAnimationFrame(tick);
      } else {
        window.scrollTo({ top: targetTop, behavior: 'auto' });
      }
    };
    window.requestAnimationFrame(tick);
  };

  button.addEventListener('click', () => animateScrollTo(getEntryScrollTop()), { signal });
  window.addEventListener('scroll', onScroll, { passive: true, signal });
  window.addEventListener('resize', onScroll, { passive: true, signal });
  syncVisibility();
}

/* ============================================================
   SMART VIEWPORT POSITIONING (Instant on SPA nav, non-blocking on load)
   ============================================================ */
function positionViewport(options: { instant: boolean; restoreScrollY?: number }): void {
  const pageRoot = document.getElementById('spa-page-root');
  const skipOnMobile = pageRoot?.getAttribute('data-viewport-skip-mobile') === 'true';

  if (typeof options.restoreScrollY === 'number') {
    window.scrollTo({ top: options.restoreScrollY, behavior: 'auto' });
    return;
  }

  const hash = window.location.hash ? decodeURIComponent(window.location.hash.slice(1)) : '';
  if (hash) {
    const hashTarget = document.getElementById(hash);
    if (hashTarget) {
      hashTarget.scrollIntoView({ block: 'start', behavior: 'auto' });
      return;
    }
  }

  if (skipOnMobile && window.matchMedia('(max-width: 1023px)').matches) {
    if (options.instant) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    return;
  }

  const contentStart = document.querySelector('[data-content-start]');
  if (!contentStart) {
    if (options.instant) window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }

  const contentTop = contentStart.getBoundingClientRect().top + window.scrollY;
  const targetTop = Math.max(0, Math.round(contentTop - window.innerHeight * 0.22));
  if (Math.abs(window.scrollY - targetTop) <= 2) return;

  if (options.instant) {
    window.scrollTo({ top: targetTop, behavior: 'auto' });
    return;
  }

  // Initial cold visit: smooth glide right after layout is ready (no waiting for all lazy images!)
  const startTop = window.scrollY;
  const delta = targetTop - startTop;
  const duration = 380;
  const startTs = performance.now();
  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
  const tick = (now: number) => {
    const progress = Math.min(1, (now - startTs) / duration);
    window.scrollTo({ top: startTop + delta * easeOutCubic(progress), behavior: 'auto' });
    if (progress < 1) window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

/* ============================================================
   4-TIER INTELLIGENT PREFETCHER (Idle + Viewport + Hover + PointerDown)
   ============================================================ */
let linkObserver: IntersectionObserver | null = null;
const queuedPrefetches = new Set<string>();
const prefetchQueue: string[] = [];
let activePrefetches = 0;
const MAX_CONCURRENT_PREFETCH = 2;

function pumpPrefetchQueue(): void {
  if (isSaveData()) return;
  while (activePrefetches < MAX_CONCURRENT_PREFETCH && prefetchQueue.length > 0) {
    const nextUrl = prefetchQueue.shift()!;
    if (pageCache.has(nextUrl)) continue;
    activePrefetches += 1;
    void fetchAndCachePage(nextUrl, 'low').finally(() => {
      activePrefetches -= 1;
      pumpPrefetchQueue();
    });
  }
}

function enqueuePrefetch(rawHref: string): void {
  if (isSaveData()) return;
  const key = normalizeUrl(rawHref);
  if (!key || !isSpaNavigableUrl(key)) return;
  if (key === normalizeUrl(window.location.href)) return;
  if (pageCache.has(key) || queuedPrefetches.has(key)) return;
  queuedPrefetches.add(key);
  prefetchQueue.push(key);
  pumpPrefetchQueue();
}

function observeLinksForPrefetch(container: ParentNode = document): void {
  if (isSaveData() || !('IntersectionObserver' in window)) return;
  if (!linkObserver) {
    linkObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const a = entry.target as HTMLAnchorElement;
          linkObserver?.unobserve(a);
          if (a.href) enqueuePrefetch(a.href);
        }
      },
      { rootMargin: '160px' },
    );
  }
  const anchors = container.querySelectorAll('a[href]');
  anchors.forEach((node) => {
    if (!(node instanceof HTMLAnchorElement)) return;
    if (node.target === '_blank' || node.hasAttribute('download')) return;
    const rawAttr = node.getAttribute('href') || '';
    if (!rawAttr || rawAttr.startsWith('#') || rawAttr.startsWith('mailto:') || rawAttr.startsWith('javascript:')) return;
    if (!isSpaNavigableUrl(node.href)) return;
    linkObserver?.observe(node);
  });
}

function scheduleCoreIdlePrefetch(): void {
  if (isSaveData()) return;
  const base = getSiteBase();
  const corePaths = [base, `${base}articles/`, `${base}moments/`, `${base}bio/`, `${base}about/`];

  const run = () => {
    void loadSearchIndex();
    corePaths.forEach((p) => enqueuePrefetch(p));
    observeLinksForPrefetch(document);
  };

  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 1500 });
  } else {
    globalThis.setTimeout(run, 800);
  }
}

/* ============================================================
   ZERO-RELOAD SPA ROUTER (Instant page switching)
   ============================================================ */
function mountPageModules(): void {
  if (pageAbortController) {
    pageAbortController.abort();
  }
  pageAbortController = new AbortController();
  const { signal } = pageAbortController;

  initArchivePage(signal);
  initCodeBlocks(signal);
  initArticlePage(signal);
  initScrollTopButton(signal);
  observeLinksForPrefetch(document.getElementById('spa-page-root') || document);
}

async function navigateTo(
  rawHref: string,
  options: { push?: boolean; restoreScrollY?: number } = {},
): Promise<void> {
  const push = options.push !== false;
  const startTime = performance.now();
  const fromUrl = window.location.href;

  let targetUrlObj: URL;
  try {
    targetUrlObj = new URL(rawHref, window.location.href);
  } catch {
    window.location.href = rawHref;
    return;
  }

  // Same-page hash navigation: let browser jump cleanly
  if (
    targetUrlObj.origin === window.location.origin &&
    targetUrlObj.pathname === window.location.pathname &&
    targetUrlObj.search === window.location.search
  ) {
    if (targetUrlObj.hash) {
      if (push) history.pushState({ scrollY: window.scrollY }, '', targetUrlObj.href);
      const id = decodeURIComponent(targetUrlObj.hash.slice(1));
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    return;
  }

  const key = normalizeUrl(targetUrlObj.href);
  if (!key || !isSpaNavigableUrl(key)) {
    window.location.href = targetUrlObj.href;
    return;
  }

  const currentKey = normalizeUrl(window.location.href);
  if (currentKey) {
    scrollPositions.set(currentKey, window.scrollY);
  }

  const mySeq = ++navSeq;
  const cacheHit = pageCache.has(key);
  const parsed = await fetchAndCachePage(key, 'high');

  if (mySeq !== navSeq) return;
  if (!parsed) {
    window.location.href = targetUrlObj.href;
    return;
  }

  await ensureStylesheetsLoaded(parsed.stylesheets);
  if (mySeq !== navSeq) return;

  const swapStart = performance.now();
  const pageRoot = document.getElementById('spa-page-root');
  if (!pageRoot) {
    window.location.href = targetUrlObj.href;
    return;
  }

  // Sync document metadata & scoped attributes
  document.title = parsed.title;
  const canonicalEl = document.querySelector('link[rel="canonical"]');
  if (canonicalEl && parsed.canonical) {
    canonicalEl.setAttribute('href', parsed.canonical);
  }
  syncInlineStyles(parsed.inlineStyles);
  syncAstroAttrs(document.documentElement, parsed.htmlAstroAttrs);
  document.body.className = parsed.bodyClass;
  syncAstroAttrs(document.body, parsed.bodyAstroAttrs);

  // Persistent Hero: update title & mobile overlay without reloading/flashing image
  updatePersistentHero(parsed.heroTitle, parsed.heroOverlay);

  // Swap main page content in a single atomic write
  pageRoot.setAttribute('data-page-kind', parsed.pageKind);
  pageRoot.setAttribute('data-viewport-skip-mobile', parsed.skipOnMobile ? 'true' : 'false');
  pageRoot.innerHTML = parsed.pageRootHtml;

  // Update URL history
  const finalHref = targetUrlObj.hash ? `${parsed.finalUrl.split('#')[0]}${targetUrlObj.hash}` : parsed.finalUrl;
  if (push) {
    history.pushState({ spa: true }, '', finalHref);
  }

  // Re-bind interactive modules for the new page
  mountPageModules();

  // Instant viewport positioning (0ms delay!)
  positionViewport({ instant: true, restoreScrollY: options.restoreScrollY });

  const endTime = performance.now();
  window.__BLOG_NAV_METRICS__ = window.__BLOG_NAV_METRICS__ || [];
  window.__BLOG_NAV_METRICS__.push({
    from: fromUrl,
    to: finalHref,
    cacheHit,
    totalMs: Number((endTime - startTime).toFixed(2)),
    swapMs: Number((endTime - swapStart).toFixed(2)),
  });
}

function cacheCurrentPageSnapshot(): void {
  const key = normalizeUrl(window.location.href);
  const pageRoot = document.getElementById('spa-page-root');
  if (!key || !pageRoot) return;
  const heroSection = document.querySelector('[data-hero]');
  const stylesheets = Array.from(document.querySelectorAll('head link[rel="stylesheet"]'))
    .map((el) => (el as HTMLLinkElement).href)
    .filter(Boolean);
  const inlineStyles = Array.from(document.querySelectorAll('head style'))
    .map((el) => el.textContent || '')
    .filter((text) => text.trim().length > 0 && !text.includes('.font-load-hidden') && !text.includes('::view-transition-old(root)'));

  pageCache.set(key, {
    finalUrl: key,
    title: document.title,
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || key,
    htmlAstroAttrs: extractAstroAttrs(document.documentElement),
    bodyClass: document.body.className,
    bodyAstroAttrs: extractAstroAttrs(document.body),
    stylesheets,
    inlineStyles,
    heroTitle: heroSection?.getAttribute('data-hero-title') || '',
    heroOverlay: heroSection?.getAttribute('data-hero-overlay') === 'true',
    pageRootHtml: pageRoot.innerHTML,
    pageKind: pageRoot.getAttribute('data-page-kind') || '',
    skipOnMobile: pageRoot.getAttribute('data-viewport-skip-mobile') === 'true',
  });
}

function initInstantRouter(): void {
  cacheCurrentPageSnapshot();

  // High-priority prefetch on hover / focus / pointerdown
  const handleIntent = (event: Event) => {
    if (isSaveData()) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    const rawAttr = anchor.getAttribute('href') || '';
    if (!rawAttr || rawAttr.startsWith('#') || rawAttr.startsWith('mailto:') || rawAttr.startsWith('javascript:')) return;
    if (!isSpaNavigableUrl(anchor.href)) return;
    void fetchAndCachePage(anchor.href, 'high');
  };

  document.addEventListener('pointerover', handleIntent, { passive: true });
  document.addEventListener('focusin', handleIntent, { passive: true });
  document.addEventListener('pointerdown', handleIntent, { passive: true });

  // Intercept internal link clicks for instant zero-reload swap
  document.addEventListener('click', (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    if (event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    if (anchor.target && anchor.target !== '_self') return;
    if (anchor.hasAttribute('download')) return;
    const rawAttr = anchor.getAttribute('href') || '';
    if (!rawAttr || rawAttr.startsWith('mailto:') || rawAttr.startsWith('tel:') || rawAttr.startsWith('javascript:')) return;
    if (rawAttr.startsWith('#')) return;
    if (!isSpaNavigableUrl(anchor.href)) return;

    event.preventDefault();
    void navigateTo(anchor.href, { push: true });
  });

  // Instant back/forward navigation with scroll restoration
  window.addEventListener('popstate', () => {
    const key = normalizeUrl(window.location.href);
    const savedY = key ? scrollPositions.get(key) : undefined;
    void navigateTo(window.location.href, { push: false, restoreScrollY: savedY });
  });

  window.__BLOG_NAVIGATE__ = navigateTo;
}

/* ============================================================
   SERVICE WORKER REGISTRATION (Instant repeat & offline cache)
   ============================================================ */
function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  if (window.location.protocol !== 'https:' && window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost') {
    return;
  }
  const swUrl = `${getSiteBase()}sw.js`;
  const register = () => {
    navigator.serviceWorker.register(swUrl, { scope: getSiteBase() }).catch(() => {});
  };
  if (document.readyState === 'complete') {
    window.setTimeout(register, 300);
  } else {
    window.addEventListener('load', () => window.setTimeout(register, 300), { once: true });
  }
}

/* ============================================================
   BOOTSTRAP
   ============================================================ */
function bootstrap(): void {
  if (window.__BLOG_RUNTIME_READY__) return;
  window.__BLOG_RUNTIME_READY__ = true;

  initHeroPersistence();
  initTopActions();
  mountPageModules();
  initInstantRouter();

  // Cold-visit initial viewport positioning (runs right after layout without waiting for all lazy images)
  window.requestAnimationFrame(() => {
    positionViewport({ instant: false });
  });

  scheduleCoreIdlePrefetch();
  registerServiceWorker();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
