import type { ComponentMeta, IndexPayload, KanjiDetail, LexSearchTuple } from './types';

let indexPromise: Promise<IndexPayload> | null = null;
let compMetaPromise: Promise<ComponentMeta> | null = null;
let lexPromise: Promise<LexSearchTuple[]> | null = null;

// A page only contains part of each bucket. Keep it separate so a page
// prefetch can never make a subsequent chunk lookup appear complete.
const gridDetails = new Map<string, KanjiDetail>();
const gridLoaded = new Set<number>();
const gridPromises = new Map<number, Promise<Record<string, KanjiDetail> | null>>();
const charGridPromises = new Map<string, Promise<Record<string, KanjiDetail> | null>>();

export function warmGridPage(
  page: number,
  chars?: string[],
): Promise<Record<string, KanjiDetail> | null> {
  if (gridLoaded.has(page)) return Promise.resolve(null);
  let p = gridPromises.get(page);
  if (!p) {
    const request: Promise<Record<string, KanjiDetail> | null> = fetch(
      '/data/grid/' + page + '.json',
      { priority: 'low' },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error('Grid unavailable');
        const rows: Record<string, KanjiDetail> = await response.json();
        for (const [char, detail] of Object.entries(rows)) gridDetails.set(char, detail);
        gridLoaded.add(page);
        return rows;
      })
      .catch(() => null)
      .finally(() => {
        gridPromises.delete(page);
        for (const [ch, entry] of charGridPromises) {
          if (entry === request) charGridPromises.delete(ch);
        }
      });
    p = request;
    gridPromises.set(page, p);
  }
  if (chars?.length) {
    for (const ch of chars) {
      if (!getCachedKanjiDetail(ch) && !charGridPromises.has(ch)) {
        charGridPromises.set(ch, p);
      }
    }
  }
  return p;
}

const chunkPromises = new Map<string, Promise<Record<string, KanjiDetail>>>();
const chunkCache = new Map<string, Record<string, KanjiDetail>>();

export function chunkBucket(char: string): string {
  const cp = char.codePointAt(0) ?? 0;
  return (cp & 63).toString(16).padStart(2, '0');
}

export function loadIndex(): Promise<IndexPayload> {
  if (!indexPromise) {
    indexPromise = fetch('/data/index.json').then((r) => {
      if (!r.ok) throw new Error('Không tải được index.json');
      return r.json();
    });
  }
  return indexPromise;
}

export function loadComponentMeta(): Promise<ComponentMeta> {
  if (!compMetaPromise) {
    compMetaPromise = fetch('/data/components-meta.json').then((r) => {
      if (!r.ok) throw new Error('Không tải được components-meta.json');
      return r.json();
    }).catch(error => {
      compMetaPromise = null;
      throw error;
    });
  }
  return compMetaPromise;
}

export function loadLexSearch(): Promise<LexSearchTuple[]> {
  if (!lexPromise) {
    lexPromise = fetch('/data/lex-search.json').then((r) => {
      if (!r.ok) throw new Error('Không tải được lex-search.json');
      return r.json();
    });
  }
  return lexPromise;
}

export function getCachedKanjiDetail(char: string): KanjiDetail | null {
  const data = chunkCache.get(chunkBucket(char));
  return data?.[char] ?? gridDetails.get(char) ?? null;
}

export async function loadKanjiDetail(char: string): Promise<KanjiDetail | null> {
  const ready = getCachedKanjiDetail(char);
  if (ready) return ready;
  const pendingGrid = charGridPromises.get(char);
  if (pendingGrid) {
    const rows = await pendingGrid;
    const fromGrid = rows?.[char] ?? getCachedKanjiDetail(char);
    if (fromGrid) return fromGrid;
  }
  const bucket = chunkBucket(char);
  if (chunkCache.has(bucket)) {
    return chunkCache.get(bucket)?.[char] ?? null;
  }
  let p = chunkPromises.get(bucket);
  if (!p) {
    p = fetch(`/data/chunks/${bucket}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`Không tải được chunk ${bucket}`);
        return r.json();
      })
      .then((json: Record<string, KanjiDetail>) => {
        chunkCache.set(bucket, json);
        return json;
      })
      .finally(() => chunkPromises.delete(bucket));
    chunkPromises.set(bucket, p);
  }
  const map = await p;
  return map[char] ?? null;
}

export type TrackEventType = 'page_view' | 'kanji_open' | 'search' | 'search_miss';

export function trackEvent(payload: {
  event_type: TrackEventType;
  kanji_char?: string;
  query?: string;
  path?: string;
}): void {
  if (typeof window === 'undefined') return;
  const body = JSON.stringify({
    ...payload,
    path: payload.path ?? (window.location.pathname.replace(/\/$/, '') || '/'),
    referrer_host: (() => {
      try {
        if (!document.referrer) return '';
        const host = new URL(document.referrer).hostname;
        return host === location.hostname ? 'internal' : host;
      } catch {
        return '';
      }
    })(),
  });
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/track', blob)) return;
    }
    fetch('/api/track', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must never interrupt user interactions.
  }
}
