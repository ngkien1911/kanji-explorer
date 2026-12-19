export type ScaleId = 'jlpt' | 'wk' | 'grade';

export interface KanjiIndexItem {
  id: string;
  k: string;
  h: string;
  alt: string[];
  vi: string[];
  en: string[];
  l: number; // 1..5 (N1..N5)
  w: number | null; // WaniKani 1..60
  g: number | null; // KANJIDIC2 grade 1..6, 8 (Joyo), 9 (Jinmeiyo)
  n: number; // strokes
  r: number | null; // freq rank
  rad: string;
  rn: number;
  o: string[];
  u: string[];
}

export interface ComponentChip {
  id: string;
  name: string;
  title: string;
  ids: number[];
  segments: [number, number, number][];
}

export interface AlternateRadical {
  id: string;
  symbol: string;
}

// [lexIndex, kind, word, reading, shortMeaning, viFlag, level, tag, otherMeanings]
export type ChunkWordTuple = [
  number,
  string | (string | null)[] | null,
  string,
  string,
  string,
  boolean,
  string | null,
  string,
  string[],
];

// [word, reading, shortMeaning, viFlag, level, tag, otherMeanings]
export type LexSearchTuple = [
  string,
  string,
  string,
  boolean,
  string | null,
  string,
  string[],
];

export interface KanjiDetail {
  paths: string[];
  chips: ComponentChip[];
  alternateRadical: AlternateRadical | null;
  words: ChunkWordTuple[];
  names: [string, string][];
}

export interface ComponentMeta {
  exact: Record<string, string>;
  labels: Record<string, [string | null, string]>;
  images: Record<string, string>;
}

export interface RadicalSummary {
  symbol: string;
  name: string;
  strokes: number;
  total: number;
}

export interface IndexPayload {
  meta: {
    totalKanji: number;
    totalVocab: number;
    levels: Record<string, number>;
    versions: {
      openjlpt: string;
      kanjiLevelOverrides: number;
      wanikaniMatched: number;
    };
  };
  radicals: Record<string, RadicalSummary>;
  kanji: KanjiIndexItem[];
}

export interface SsgWord {
  word: string;
  reading: string;
  meaning: string;
  vi: boolean;
  level: string | null;
  tag: string;
  kind: string | null;
}

export interface SsgKanji extends KanjiIndexItem {
  paths: string[];
  chips: ComponentChip[];
  alternateRadical: AlternateRadical | null;
  words: SsgWord[];
  wordCount: number;
  names: [string, string][];
  sameRadical: string[];
}

export interface SsgRadical {
  number: number;
  character: string;
  hanviet: string;
  meaning: string;
  strokes: number;
  variants: string[];
  total: number;
  chars: string[];
}

export interface SsgPayload {
  meta: IndexPayload['meta'];
  kanji: SsgKanji[];
  radicals: SsgRadical[];
}
