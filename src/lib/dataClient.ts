import type { ComponentMeta, IndexPayload, KanjiDetail, LexSearchTuple } from './types';

let indexPromise: Promise<IndexPayload> | null = null;
let compMetaPromise: Promise<ComponentMeta> | null = null;
let lexPromise: Promise<LexSearchTuple[]> | null = null;

const details = new Map<string, KanjiDetail>();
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
        for (const [char, detail] of Object.entries(rows)) details.set(char, detail);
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

const detailPromises = new Map<string, Promise<KanjiDetail | null>>();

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
    }).catch(error => {
      lexPromise = null;
      throw error;
    });
  }
  return lexPromise;
}

export function getCachedKanjiDetail(char: string): KanjiDetail | null {
  return details.get(char) ?? null;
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
  const code = char.codePointAt(0);
  if (code === undefined || String.fromCodePoint(code) !== char) return null;
  let request = detailPromises.get(char);
  if (!request) {
    request = fetch(`/data/detail/${code.toString(16)}.json`)
      .then(async response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error('Detail unavailable');
        const detail: KanjiDetail = await response.json();
        details.set(char, detail);
        return detail;
      })
      .finally(() => detailPromises.delete(char));
    detailPromises.set(char, request);
  }
  return request;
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
