import type { KanjiIndexItem, LexSearchTuple } from '../types.ts';
import type {
  LearnStatus, PassageAnalysis, ReaderToken, VocabUnlockItem, VocabUnlockResult,
} from './types.ts';

export interface ReaderIndex {
  entries: [number, string[]][];
  bySurface: Map<string, number[]>;
  maxWordLen: number;
}

export function buildReaderIndex(lex: LexSearchTuple[]): ReaderIndex {
  const entries: ReaderIndex['entries'] = [];
  const bySurface = new Map<string, number[]>();
  let maxWordLen = 0;
  lex.forEach(([word], index) => {
    if (!word) return;
    const han = new Set(word.match(/\p{Unified_Ideograph}/gu));
    if (han.size) entries.push([index, [...han]]);
    const indices = bySurface.get(word);
    if (indices) indices.push(index);
    else bySurface.set(word, [index]);
    maxWordLen = Math.max(maxWordLen, [...word].length);
  });
  return { entries, bySurface, maxWordLen };
}

function rankWords(a: VocabUnlockItem, b: VocabUnlockItem): number {
  return Number(b.level?.slice(1) ?? 0) - Number(a.level?.slice(1) ?? 0)
    || Number(b.vi) - Number(a.vi)
    || [...a.word].length - [...b.word].length
    || a.index - b.index;
}

export function computeVocabUnlocks(
  readerIdx: ReaderIndex, lex: LexSearchTuple[], knownSet: Set<string>, limit = 120,
): VocabUnlockResult {
  const known: VocabUnlockItem[] = [];
  const next: VocabUnlockItem[] = [];
  entries: for (const [index, han] of readerIdx.entries) {
    let missingChar: string | null = null;
    for (const char of han) {
      if (knownSet.has(char)) continue;
      if (missingChar !== null) continue entries;
      missingChar = char;
    }
    const [word, reading, meaning, vi, level, tag] = lex[index];
    const group = missingChar === null ? known : next;
    group.push({ index, word, reading, meaning, vi, level, tag, missingChar });
  }
  const size = Math.max(0, limit);
  return {
    knownTotal: known.length, iPlusOneTotal: next.length,
    knownWords: known.sort(rankWords).slice(0, size),
    iPlusOneWords: next.sort(rankWords).slice(0, size),
  };
}

export function analyzeJapaneseText(
  text: string, byChar: ReadonlyMap<string, KanjiIndexItem>, readerIdx: ReaderIndex,
  lex: LexSearchTuple[], getStatus: (char: string) => LearnStatus,
): PassageAnalysis {
  const points = [...text];
  const tokens: ReaderToken[] = [];
  const seen = new Map<string, LearnStatus | 'unsupported'>();
  let totalKanjiInstances = 0;
  for (let start = 0; start < points.length;) {
    let length = Math.min(readerIdx.maxWordLen, points.length - start);
    let index: number | undefined;
    for (; length > 0; length--) {
      const surface = points.slice(start, start + length).join('');
      index = readerIdx.bySurface.get(surface)?.[0];
      if (index !== undefined) break;
    }
    const slice = points.slice(start, start + (length || 1));
    start += slice.length;
    const chars = slice.map((ch): ReaderToken['chars'][number] => {
      const isHan = /\p{Unified_Ideograph}/u.test(ch);
      if (!isHan) return { ch, isHan, status: 'unsupported' };
      totalKanjiInstances++;
      const status = seen.get(ch) ?? (byChar.has(ch) ? getStatus(ch) : 'unsupported');
      seen.set(ch, status);
      return { ch, isHan, status };
    });
    const token: ReaderToken = { text: slice.join(''), isWord: index !== undefined, chars };
    if (index !== undefined) {
      const [, reading, meaning, vi] = lex[index];
      Object.assign(token, { reading, meaning, vi });
    }
    tokens.push(token);
  }

  const unknownChars: string[] = [];
  let knownUniqueCount = 0;
  let learningUniqueCount = 0;
  for (const [char, status] of seen) {
    if (status === 'known') knownUniqueCount++;
    if (status === 'learning') learningUniqueCount++;
    if (status === 'unseen') unknownChars.push(char);
  }
  const uniqueKanji = seen.size;
  return {
    tokens, totalKanjiInstances, uniqueKanji, knownUniqueCount, learningUniqueCount, unknownChars,
    coveragePct: uniqueKanji ? Math.round(knownUniqueCount / uniqueKanji * 100) : 100,
  };
}
