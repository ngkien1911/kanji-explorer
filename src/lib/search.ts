import type { KanjiIndexItem, LexSearchTuple, ScaleId } from './types';
import { vocabularyMeaning } from './vocabulary';

export const PAGE_SIZE = 42;

export interface SearchField {
  text: string;
  raw: string;
  folded: string;
}

export function normVi(x: string): string {
  return x
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('đ', 'd');
}

export function cleanText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function makeField(text: string): SearchField {
  const raw = cleanText(text);
  return { text, raw, folded: normVi(raw) };
}

export function scoreField(f: SearchField, term: string, plain: boolean): number {
  const text = plain ? f.folded : f.raw;
  const penalty = plain && !` ${f.raw} `.includes(` ${term} `) ? 1 : 0;
  if (text === term) return penalty;
  if (text.startsWith(`${term} `)) return 2 + penalty;
  return ` ${text} `.includes(` ${term} `) ? 4 + penalty : Infinity;
}

export function sortByScale(a: KanjiIndexItem, b: KanjiIndexItem, scale: ScaleId): number {
  const rank = (x: KanjiIndexItem, y: KanjiIndexItem) => (x.r || 9999) - (y.r || 9999);
  const levels = (x: KanjiIndexItem, y: KanjiIndexItem) => y.l - x.l || rank(x, y);
  if (scale === 'wk') return (a.w || 999) - (b.w || 999) || levels(a, b);
  if (scale === 'grade') return (a.g || 99) - (b.g || 99) || rank(a, b);
  return levels(a, b);
}

export function matchFilters(
  d: { l: number; w: number | null; g: number | null },
  scale: ScaleId,
  lvl: number,
  wkFilter: number,
  gradeFilter: number,
): boolean {
  if (scale === 'jlpt' && lvl && d.l !== lvl) return false;
  if (scale === 'wk' && wkFilter) {
    if (wkFilter === 7) return d.w === null;
    const min = (wkFilter - 1) * 10 + 1;
    const max = wkFilter * 10;
    if (d.w === null || d.w < min || d.w > max) return false;
  }
  if (scale === 'grade' && gradeFilter && d.g !== gradeFilter) return false;
  return true;
}

export function matchVocabLevel(levelStr: string | null, scale: ScaleId, lvl: number): boolean {
  if (scale !== 'jlpt' || !lvl) return true;
  if (!levelStr) return false;
  return Number(levelStr.slice(1)) === lvl;
}

export interface SearchWordIndex {
  fields: SearchField[];
  gloss: string;
}

export function buildWordIndex(lex: LexSearchTuple[]): SearchWordIndex[] {
  return lex.map((row) => {
    const texts = [row[2], ...row[6]].filter(Boolean);
    const fields = texts.map(makeField);
    return { fields, gloss: [...new Set(texts.map(vocabularyMeaning))].join(' · ') };
  });
}

export function buildKanjiMeaningsMap(kanji: KanjiIndexItem[]): Map<string, SearchField[]> {
  const map = new Map<string, SearchField[]>();
  for (const d of kanji) {
    const unique = [...new Set([...d.vi, d.h, ...d.alt, ...(d.vi.length ? [] : d.en)].filter(Boolean))];
    map.set(d.k, unique.map(makeField));
  }
  return map;
}
