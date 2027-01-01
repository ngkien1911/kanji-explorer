import { kataToHira, romajiToHiragana } from '../search.ts';
import type { KanjiDetail, KanjiIndexItem } from '../types.ts';
import type { ContextQuizItem, FsrsGrade, LearnCard } from './types.ts';

const HAN_RE = /\p{Unified_Ideograph}/gu;

function stripReading(reading: string): string {
  return kataToHira(reading.replace(/[\s・.-]+/g, ''));
}

export function selectContextWord(
  kanji: KanjiIndexItem, detail: KanjiDetail | null, knownSet: Set<string>,
): ContextQuizItem {
  const char = kanji.k;
  const ranked = (detail?.words ?? []).map((row, index) => {
    const others = new Set(row[2].match(HAN_RE));
    others.delete(char);
    const missing = [...others].filter(other => !knownSet.has(other)).length;
    return { row, index, missing };
  });
  ranked.sort((a, b) => a.missing - b.missing
    || Number(!!a.row[6]) - Number(!!b.row[6])
    || Number(b.row[5]) - Number(a.row[5])
    || a.index - b.index);

  if (ranked.length) {
    const [, , word, reading, meaning, vi, tag] = ranked[0].row;
    return {
      char, word, reading, meaning, vi, tag, level: null,
      isStandalone: false, targetReadings: [stripReading(reading)],
    };
  }

  const targetReadings = [...new Set([...kanji.o, ...kanji.u].map(stripReading).filter(Boolean))];
  return {
    char, word: char, reading: targetReadings[0] ?? '', targetReadings,
    meaning: kanji.vi[0] ?? kanji.en[0] ?? '', vi: !!kanji.vi.length,
    level: 'N' + kanji.l, tag: '', isStandalone: true,
  };
}

export function normalizeReadingInput(raw: string): string {
  const cleaned = raw.normalize('NFKC').trim().toLowerCase();
  // The shared converter consumes both letters of "nn". Keep the onset of the next syllable.
  const romaji = cleaned.replace(/nn(?=[aeiouyāēīōū])/g, "n'n");
  return romajiToHiragana(romaji) ?? stripReading(cleaned);
}

export function checkReadingAnswer(input: string, item: ContextQuizItem): boolean {
  const answer = normalizeReadingInput(input);
  return !!answer && item.targetReadings.some(reading => stripReading(reading) === answer);
}

export function shouldSuggestWriting(card: LearnCard | null, grade: FsrsGrade): boolean {
  return grade === 1 || (card !== null && card.lapses >= 2);
}
