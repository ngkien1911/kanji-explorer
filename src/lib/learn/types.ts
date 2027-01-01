export type LearnStatus = 'unseen' | 'learning' | 'known';
export type FsrsState = 'new' | 'learning' | 'review' | 'relearning';
export type FsrsGrade = 1 | 2 | 3 | 4;

export interface LearnCard {
  due: number;
  lastReview: number | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: FsrsState;
  status: LearnStatus;
  note?: string;
  updatedAt: number;
}

export interface LearnBackup {
  version: 1;
  cards: Record<string, LearnCard>;
}

export type PhoneticFamilyTuple = [componentId: string, on: string, members: string, matchCount: number];

export interface PhoneticFamily {
  id: string;
  on: string;
  members: string[];
  matchCount: number;
  totalCount: number;
  ratio: number;
}

export interface SimilarPayload {
  pairs: Record<string, string>;
  overrides: Record<string, [number[], number[]]>;
}

export interface ContextQuizItem {
  char: string;
  word: string;
  reading: string;
  meaning: string;
  vi: boolean;
  level: string | null;
  tag: string;
  isStandalone: boolean;
  targetReadings: string[];
}

export interface StrokePoint {
  x: number;
  y: number;
}

export interface StrokeMatchResult {
  ok: boolean;
  reason?: 'tap' | 'start' | 'end' | 'distance' | 'direction' | 'length';
  score: number;
}

export interface ReaderToken {
  text: string;
  isWord: boolean;
  reading?: string;
  meaning?: string;
  vi?: boolean;
  chars: { ch: string; isHan: boolean; status: LearnStatus | 'unsupported' }[];
}

export interface PassageAnalysis {
  tokens: ReaderToken[];
  totalKanjiInstances: number;
  uniqueKanji: number;
  knownUniqueCount: number;
  learningUniqueCount: number;
  unknownChars: string[];
  coveragePct: number;
}

export interface VocabUnlockItem {
  index: number;
  word: string;
  reading: string;
  meaning: string;
  vi: boolean;
  level: string | null;
  tag: string;
  missingChar: string | null;
}

export interface VocabUnlockResult {
  knownTotal: number;
  iPlusOneTotal: number;
  knownWords: VocabUnlockItem[];
  iPlusOneWords: VocabUnlockItem[];
}

export interface StarterPack {
  id: string;
  title: string;
  subtitle: string;
  chars: string;
}

export interface SamplePassage {
  id: string;
  level: string;
  title: string;
  text: string;
  translation: string;
}
