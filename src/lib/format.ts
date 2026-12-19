import type { ScaleId } from './types';

export const JLPT_COLORS = ['', '#ec5935', '#d8970b', '#2979eb', '#00a993', '#68ae35'] as const;

export const SCALE_CHOICES: [ScaleId, string][] = [
  ['jlpt', 'Cấp JLPT'],
  ['wk', 'WaniKani'],
  ['grade', 'Lớp học'],
];

export const WK_BANDS: [number, string][] = [
  [0, 'Tất cả'],
  [1, '1–10'],
  [2, '11–20'],
  [3, '21–30'],
  [4, '31–40'],
  [5, '41–50'],
  [6, '51–60'],
  [7, 'Ngoài WK'],
];

export const GRADE_CHOICES: [number, string, string][] = [
  [0, 'Tất cả', 'Tất cả'],
  [1, 'L1', 'Lớp 1'],
  [2, 'L2', 'Lớp 2'],
  [3, 'L3', 'Lớp 3'],
  [4, 'L4', 'Lớp 4'],
  [5, 'L5', 'Lớp 5'],
  [6, 'L6', 'Lớp 6'],
  [8, 'THCS', 'THCS'],
  [9, 'Tên riêng', 'Tên riêng'],
];

export function gradeShort(g: number | null): string {
  if (g !== null && g >= 1 && g <= 6) return `L${g}`;
  if (g === 8) return 'THCS';
  if (g === 9) return 'Tên riêng';
  return '';
}

export function gradeLabel(g: number | null): string {
  if (g !== null && g >= 1 && g <= 6) return `Lớp ${g}`;
  if (g === 8) return 'THCS (Jōyō)';
  if (g === 9) return 'Tên riêng (Jinmeiyō)';
  return '';
}

export function wkBandSlug(band: number): string {
  if (band === 7) return 'ngoai-wk';
  return `${(band - 1) * 10 + 1}-${band * 10}`;
}

export function gradeSlug(g: number): string {
  if (g >= 1 && g <= 6) return String(g);
  if (g === 8) return 'thcs';
  if (g === 9) return 'ten-rieng';
  return '';
}

export function readingLabel(d: { h: string; en: string[] }): string {
  return d.h || (d.en.includes('(kokuji)') ? 'Quốc tự' : 'Chưa có âm Hán Việt');
}

export function readingList(d: { h: string; alt: string[]; en: string[] }): string {
  return [readingLabel(d), ...d.alt].join(', ');
}

export function toneName(kind: string | (string | null)[] | null): string {
  if (Array.isArray(kind)) {
    return kind.map((k, i) => `Lần ${i + 1}: ${toneName(k)}`).join(' · ');
  }
  if (kind === 'whole_word') return 'Đọc theo cả từ';
  if (kind === 'reading_group') return 'Đọc theo cụm chữ';
  if (kind === 'on') return 'Âm On · Katakana';
  if (kind === 'kun') return 'Âm Kun · Hiragana';
  return 'Chưa phân loại âm';
}

export function cleanReadings(arr: string[]): string[] {
  return [...new Set(arr.map((x) => x.replace(/[.-]/g, '')))];
}

export function kanjiHref(char: string): string {
  return `/kanji/${encodeURIComponent(char)}`;
}
