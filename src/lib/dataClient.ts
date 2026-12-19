import type { ComponentMeta, IndexPayload, KanjiDetail, LexSearchTuple } from './types';

let indexPromise: Promise<IndexPayload> | null = null;
let compMetaPromise: Promise<ComponentMeta> | null = null;
let lexPromise: Promise<LexSearchTuple[]> | null = null;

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
  return data?.[char] ?? null;
}

export async function loadKanjiDetail(char: string): Promise<KanjiDetail | null> {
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
    path: payload.path ?? window.location.pathname,
    referrer_host: (() => {
      try {
        return document.referrer ? new URL(document.referrer).hostname : '';
      } catch {
        return '';
      }
    })(),
  });
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon('/api/track', blob);
      return;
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
