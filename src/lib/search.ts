import type { KanjiIndexItem, LexSearchTuple, ScaleId } from './types';
import { vocabularyMeaning } from './vocabulary';

export const PAGE_SIZE = 42;

export interface SearchField {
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
  return { raw, folded: normVi(raw) };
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

export function kataToHira(s: string): string {
  return s.replace(/[\u30A1-\u30F6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

export function hasKana(s: string): boolean {
  return /[\u3040-\u309F\u30A0-\u30FF]/.test(s);
}

export function hasHan(s: string): boolean {
  return /\p{Script=Han}/u.test(s);
}

const ROMAJI_TABLE: Record<string, string> = {
  // 3-char combinations
  kya: 'きゃ', kyu: 'きゅ', kyo: 'きょ',
  gya: 'ぎゃ', gyu: 'ぎゅ', gyo: 'ぎょ',
  sha: 'しゃ', shu: 'しゅ', sho: 'しょ',
  sya: 'しゃ', syu: 'しゅ', syo: 'しょ',
  cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ',
  tya: 'ちゃ', tyu: 'ちゅ', tyo: 'ちょ',
  cya: 'ちゃ', cyu: 'ちゅ', cyo: 'ちょ',
  jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ',
  zya: 'じゃ', zyu: 'じゅ', zyo: 'じょ',
  nya: 'にゃ', nyu: 'にゅ', nyo: 'にょ',
  hya: 'ひゃ', hyu: 'ひゅ', hyo: 'ひょ',
  bya: 'びゃ', byu: 'びゅ', byo: 'びょ',
  pya: 'ぴゃ', pyu: 'ぴゅ', pyo: 'ぴょ',
  mya: 'みゃ', myu: 'みゅ', myo: 'みょ',
  rya: 'りゃ', ryu: 'りゅ', ryo: 'りょ',
  dya: 'ぢゃ', dyu: 'ぢゅ', dyo: 'ぢょ',
  shi: 'し', chi: 'ち', tsu: 'つ',
  // 2-char combinations
  ka: 'か', ki: 'き', ku: 'く', ke: 'け', ko: 'こ',
  ga: 'が', gi: 'ぎ', gu: 'ぐ', ge: 'げ', go: 'ご',
  sa: 'さ', si: 'し', su: 'す', se: 'せ', so: 'そ',
  za: 'ざ', zi: 'じ', zu: 'ず', ze: 'ぜ', zo: 'ぞ',
  ji: 'じ', ja: 'じゃ', ju: 'じゅ', jo: 'じょ',
  ta: 'た', ti: 'ち', tu: 'つ', te: 'て', to: 'と',
  da: 'だ', di: 'ぢ', du: 'づ', de: 'で', do: 'ど',
  na: 'な', ni: 'に', nu: 'ぬ', ne: 'ね', no: 'の',
  ha: 'は', hi: 'ひ', hu: 'ふ', he: 'へ', ho: 'ほ',
  fu: 'ふ', fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ',
  ba: 'ば', bi: 'び', bu: 'ぶ', be: 'べ', bo: 'ぼ',
  pa: 'ぱ', pi: 'ぴ', pu: 'ぷ', pe: 'ぺ', po: 'ぽ',
  ma: 'ま', mi: 'み', mu: 'む', me: 'め', mo: 'も',
  ya: 'や', yu: 'ゆ', yo: 'よ',
  ra: 'ら', ri: 'り', ru: 'る', re: 'れ', ro: 'ろ',
  wa: 'わ', wi: 'ゐ', we: 'ゑ', wo: 'を',
  // 1-char vowels
  a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お',
};

const GEMINATE_CONSONANTS = new Set(['k', 's', 't', 'p', 'c', 'g', 'z', 'd', 'b', 'h', 'f', 'j', 'r', 'm']);
const VOWELS_OR_Y = new Set(['a', 'i', 'u', 'e', 'o', 'y']);

function convertRomajiToken(token: string): string | null {
  let out = '';
  let i = 0;
  const len = token.length;
  while (i < len) {
    const ch = token[i];
    const next = token[i + 1];

    // n' or nn -> ん
    if (ch === 'n' && (next === "'" || next === 'n')) {
      out += 'ん';
      i += 2;
      continue;
    }

    // Geminate consonant (kk, ss, tt, pp, cc, etc.) -> っ
    if (next && ch === next && GEMINATE_CONSONANTS.has(ch)) {
      out += 'っ';
      i += 1;
      continue;
    }

    // Syllabic n before non-vowel/non-y or at end of token
    if (ch === 'n' && (!next || !VOWELS_OR_Y.has(next))) {
      out += 'ん';
      i += 1;
      continue;
    }

    // Special Hepburn tc -> っ (e.g., matchi -> まっち)
    if (ch === 't' && next === 'c' && token[i + 2] === 'h') {
      out += 'っ';
      i += 1;
      continue;
    }

    let matched = false;
    for (const size of [3, 2, 1]) {
      if (i + size > len) continue;
      const chunk = token.slice(i, i + size);
      const kana = ROMAJI_TABLE[chunk];
      if (kana) {
        out += kana;
        i += size;
        matched = true;
        break;
      }
    }
    if (!matched) return null;
  }
  return out || null;
}

export function romajiToHiragana(input: string): string | null {
  const trimmed = input.trim().toLowerCase().normalize('NFC');
  if (!trimmed) return null;
  if (!/^[a-zāīūēō'\s-]+$/.test(trimmed)) return null;

  const normalized = trimmed
    .replaceAll('ā', 'aa')
    .replaceAll('ī', 'ii')
    .replaceAll('ū', 'uu')
    .replaceAll('ē', 'ee')
    .replaceAll('ō', 'ou');

  const tokens = normalized.split(/[\s-]+/).filter(Boolean);
  if (!tokens.length) return null;

  let result = '';
  for (const token of tokens) {
    const converted = convertRomajiToken(token);
    if (!converted) return null;
    result += converted;
  }
  return result || null;
}

export function buildKanjiReadingsMap(kanji: KanjiIndexItem[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const d of kanji) {
    const readings = new Set<string>();
    for (const raw of [...d.o, ...d.u]) {
      const stripped = raw.replace(/^-+|-+$/g, '').trim();
      if (!stripped) continue;
      const hiraFull = kataToHira(stripped.replace(/\./g, ''));
      if (hiraFull) readings.add(hiraFull);
      if (stripped.includes('.')) {
        const stem = kataToHira(stripped.split('.')[0]);
        if (stem) readings.add(stem);
      }
    }
    map.set(d.k, [...readings]);
  }
  return map;
}

export function scoreReading(readings: string[], kanaTerm: string, isRomaji: boolean): number {
  if (!kanaTerm || !readings.length) return Infinity;
  if (readings.some((r) => r === kanaTerm)) return isRomaji ? 1 : 0;
  if ((!isRomaji || kanaTerm.length >= 2) && readings.some((r) => r.startsWith(kanaTerm))) {
    return isRomaji ? 3 : 2;
  }
  return Infinity;
}

export function parseWkParam(raw: string | null): number {
  if (!raw) return 0;
  const val = raw.trim().toLowerCase();
  const map: Record<string, number> = {
    '1': 1, '1-10': 1,
    '2': 2, '11-20': 2,
    '3': 3, '21-30': 3,
    '4': 4, '31-40': 4,
    '5': 5, '41-50': 5,
    '6': 6, '51-60': 6,
    '7': 7, 'ngoai-wk': 7,
  };
  return map[val] ?? 0;
}

export function parseGradeParam(raw: string | null): number {
  if (!raw) return 0;
  const val = raw.trim().toLowerCase();
  const map: Record<string, number> = {
    '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6,
    '8': 8, 'thcs': 8,
    '9': 9, 'ten-rieng': 9,
  };
  return map[val] ?? 0;
}

export interface SearchWordIndex {
  fields: SearchField[];
  readingHira: string;
}

// Append IDs in dictionary order. The scorer still checks the complete
// phrase, accent penalty and reading after this inexpensive shortlist.
export class SearchPostings {
  private tokens = new Map<string, number[]>();
  private prefixes = new Map<string, number[]>();

  private add(map: Map<string, number[]>, key: string, id: number) {
    const rows = map.get(key);
    if (!rows) map.set(key, [id]);
    else if (rows[rows.length - 1] !== id) rows.push(id);
  }

  indexFields(fields: SearchField[], id: number) {
    for (const field of fields) {
      for (const token of field.folded.split(' ')) this.add(this.tokens, token, id);
    }
  }

  indexReading(reading: string, id: number) {
    if (!reading) return;
    this.add(this.prefixes, reading.slice(0, 1), id);
    if (reading.length > 1) this.add(this.prefixes, reading.slice(0, 2), id);
  }

  candidates(term: string, kana: string | null): number[] {
    const a = term ? this.tokens.get(normVi(term.split(' ', 1)[0])) : undefined;
    const b = kana ? this.prefixes.get(kana.slice(0, 2)) : undefined;
    return SearchPostings.merge(a ?? [], b ?? []);
  }

  static merge(a: number[], b: number[]) {
    if (!a.length || !b.length) return a.length ? a : b;
    return [...new Set([...a, ...b])].sort((x, y) => x - y);
  }
}

export function wordGloss(row: LexSearchTuple): string {
  const texts = [row[2], ...row[6]].filter(Boolean);
  return [...new Set(texts.map(vocabularyMeaning))].join(' · ');
}

export async function buildWordIndex(lex: LexSearchTuple[]) {
  const postings = new SearchPostings();
  const entries: SearchWordIndex[] = [];
  let start = performance.now();
  for (const row of lex) {
    const texts = [row[2], ...row[6]].filter(Boolean);
    const fields = texts.map(makeField);
    const readingHira = kataToHira((row[1] || '').trim());
    postings.indexFields(fields, entries.length);
    postings.indexReading(readingHira, entries.length);
    entries.push({ fields, readingHira });
    // Yield while indexing on first use so pointer and keyboard events can run.
    if (entries.length % 128 === 0 && performance.now() - start >= 5) {
      const scheduler = (globalThis as typeof globalThis & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
      await (scheduler?.yield?.() ?? new Promise<void>(resolve => setTimeout(resolve, 0)));
      start = performance.now();
    }
  }
  return { entries, postings };
}

export function buildKanjiMeaningsMap(kanji: KanjiIndexItem[]): Map<string, SearchField[]> {
  const map = new Map<string, SearchField[]>();
  for (const d of kanji) {
    const unique = [...new Set([...d.vi, d.h, ...d.alt, ...(d.vi.length ? [] : d.en)].filter(Boolean))];
    map.set(d.k, unique.map(makeField));
  }
  return map;
}
