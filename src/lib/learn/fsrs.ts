import type { FsrsGrade, LearnCard } from './types.ts';

export const MINUTE_MS = 60_000;
export const DAY_MS = 1440 * MINUTE_MS;

const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

export function createNewCard(now = Date.now()): LearnCard {
  return {
    due: now, lastReview: null, stability: 0, difficulty: 0, reps: 0, lapses: 0,
    state: 'new', status: 'unseen', updatedAt: now,
  };
}

function clampDifficulty(value: number): number {
  return Math.max(1, Math.min(10, value));
}

function initialDifficulty(grade: FsrsGrade): number {
  return clampDifficulty(W[4] - Math.exp(W[5] * (grade - 1)) + 1);
}

function nextStability(s: number, d: number, days: number, grade: FsrsGrade): number {
  if (!days) return s * Math.exp(W[17] * (grade - 3 + W[18]));

  const retrievability = (1 + (19 / 81) * (days / s)) ** -0.5;
  if (grade === 1) {
    const forgotten = W[11] * d ** -W[12] * ((s + 1) ** W[13] - 1)
      * Math.exp(W[14] * (1 - retrievability));
    return Math.min(s, forgotten);
  }
  const modifier = grade === 2 ? W[15] : grade === 4 ? W[16] : 1;
  const growth = Math.exp(W[8]) * (11 - d) * s ** -W[9]
    * Math.expm1(W[10] * (1 - retrievability)) * modifier;
  return s * (1 + growth);
}

export function reviewCard(card: LearnCard, grade: FsrsGrade, now = Date.now()): LearnCard {
  let difficulty: number;
  let stability: number;
  if (card.state === 'new') {
    difficulty = initialDifficulty(grade);
    stability = W[grade - 1];
  } else {
    const days = Math.max(0, Math.floor((now - (card.lastReview ?? now)) / DAY_MS));
    const d = card.difficulty;
    const damped = d - W[6] * (grade - 3) * (10 - d) / 9;
    difficulty = clampDifficulty(W[7] * initialDifficulty(4) + (1 - W[7]) * damped);
    // Imported cards may contain zeros, which are singular in the power terms.
    stability = Math.max(0.01, nextStability(Math.max(0.01, card.stability), clampDifficulty(d), days, grade));
  }
  const lapse = grade === 1 && card.state === 'review';
  const state = grade === 1 ? (lapse ? 'relearning' : 'learning') : 'review';
  const interval = grade === 1 ? 10 * MINUTE_MS : Math.max(1, Math.round(stability)) * DAY_MS;
  return {
    ...card, stability, difficulty, state,
    status: state === 'review' && stability >= 14 ? 'known' : 'learning',
    due: now + interval, lastReview: now, updatedAt: now,
    reps: card.reps + 1, lapses: card.lapses + Number(lapse),
  };
}

export function previewIntervals(card: LearnCard, now = Date.now()): Record<FsrsGrade, number> {
  const interval = (grade: FsrsGrade) => reviewCard(card, grade, now).due - now;
  return { 1: interval(1), 2: interval(2), 3: interval(3), 4: interval(4) };
}

export function formatIntervalVi(ms: number): string {
  if (ms < 60 * MINUTE_MS) return Math.max(1, Math.round(ms / MINUTE_MS)) + ' phút';
  if (ms < DAY_MS) return Math.round(ms / (60 * MINUTE_MS)) + ' giờ';
  if (ms < 14 * DAY_MS) return Math.max(1, Math.round(ms / DAY_MS)) + ' ngày';
  if (ms < 60 * DAY_MS) return Math.round(ms / (7 * DAY_MS)) + ' tuần';
  if (ms < 365 * DAY_MS) return Math.round(ms / (30 * DAY_MS)) + ' tháng';
  return (ms / (365 * DAY_MS)).toFixed(1).replace(/\.0$/, '') + ' năm';
}
