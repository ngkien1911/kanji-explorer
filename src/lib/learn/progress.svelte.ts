import { createNewCard, DAY_MS, reviewCard } from './fsrs.ts';
import type { FsrsGrade, LearnBackup, LearnCard, LearnStatus } from './types.ts';

const CARDS = 'ke_learn_v1';
const DUE = 'ke_learn_due';
const DOTS = 'ke_learn_show_dots';
const invalidBackup = 'Dữ liệu học không hợp lệ.';

interface ImportResult {
  ok: boolean;
  imported: number;
  skipped: number;
  error?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function validChar(char: string): boolean {
  return [...char].length === 1 && !/\p{Surrogate}/u.test(char);
}

function trimNote(note: string): string {
  return [...note.trim()].slice(0, 240).join('');
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 8.64e15;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readCard(value: unknown): LearnCard | null {
  if (!isObject(value)) return null;
  const { due, lastReview, stability, difficulty, reps, lapses, state, status, updatedAt, note } = value;
  if (!timestamp(due) || !timestamp(updatedAt) || !(lastReview === null || timestamp(lastReview))
    || typeof stability !== 'number' || !Number.isFinite(stability) || stability < 0
    || typeof difficulty !== 'number' || !Number.isFinite(difficulty) || difficulty < 0 || difficulty > 10
    || !count(reps) || !count(lapses)
    || !(state === 'new' || state === 'learning' || state === 'review' || state === 'relearning')
    || !(status === 'unseen' || status === 'learning' || status === 'known')
    || (note !== undefined && typeof note !== 'string')) return null;
  const card = { due, lastReview, stability, difficulty, reps, lapses, state, status, updatedAt } as LearnCard;
  if (note) card.note = trimNote(note);
  return card;
}

function parseBackup(raw: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(raw);
    if (isObject(data) && data.version === 1 && isObject(data.cards)) return data.cards;
  } catch {
    // Treat malformed JSON like an unsupported backup version.
  }
  return null;
}

class LearnProgress {
  cards = $state<Record<string, LearnCard>>({});
  showDots = $state(true);
  storageError = $state('');
  initialized = $state(false);

  init(): void {
    if (typeof window === 'undefined' || this.initialized) return;
    this.initialized = true;
    window.addEventListener('storage', this.onStorage);
    try {
      this.showDots = window.localStorage.getItem(DOTS) !== '0';
      this.restore(window.localStorage.getItem(CARDS));
      this.syncDue();
    } catch {
      this.storageError = 'Không thể truy cập bộ nhớ trình duyệt.';
    }
  }

  destroy(): void {
    if (!this.initialized) return;
    window.removeEventListener('storage', this.onStorage);
    this.initialized = false;
  }

  private onStorage = (event: StorageEvent) => {
    if (event.key === CARDS || event.key === null) this.restore(event.newValue);
    if (event.key === DOTS || event.key === null) this.showDots = event.newValue !== '0';
  };

  private restore(raw: string | null): void {
    if (raw === null) {
      this.cards = {};
      return;
    }
    const entries = parseBackup(raw);
    if (!entries) {
      this.storageError = invalidBackup;
      return;
    }
    const cards: Record<string, LearnCard> = {};
    this.storageError = '';
    for (const [char, value] of Object.entries(entries)) {
      const card = readCard(value);
      if (validChar(char) && card) cards[char] = card;
      else this.storageError = invalidBackup;
    }
    this.cards = cards;
  }

  private syncDue(): void {
    window.localStorage.setItem(DUE, String(this.dueCount));
  }

  private save(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(CARDS, this.exportJSON());
      this.syncDue();
      this.storageError = '';
    } catch {
      this.storageError = 'Không lưu được tiến độ. Hãy xuất bản sao lưu trước khi đóng trang.';
    }
  }

  getCard(char: string): LearnCard | null {
    return Object.hasOwn(this.cards, char) ? this.cards[char] : null;
  }

  getStatus(char: string): LearnStatus {
    return this.getCard(char)?.status ?? 'unseen';
  }

  setStatus(char: string, status: LearnStatus): void {
    if (!validChar(char)) return;
    const now = Date.now();
    const previous = this.getCard(char);
    if (status === 'unseen') {
      delete this.cards[char];
    } else if (previous?.status === status) {
      return;
    } else if (status === 'known') {
      this.cards[char] = {
        ...(previous ?? createNewCard(now)), status, state: 'review', due: now + 30 * DAY_MS,
        stability: 30, difficulty: 5, lastReview: now, updatedAt: now,
      };
    } else {
      this.cards[char] = { ...(previous ?? createNewCard(now)), status, due: now, updatedAt: now };
    }
    this.save();
  }

  cycleStatus(char: string): LearnStatus {
    const status = this.getStatus(char);
    this.setStatus(char, status === 'unseen' ? 'learning' : status === 'learning' ? 'known' : 'unseen');
    return this.getStatus(char);
  }

  enrollMany(chars: string[], now = Date.now()): number {
    let added = 0;
    for (const char of chars) {
      if (!validChar(char) || this.getStatus(char) !== 'unseen') continue;
      this.cards[char] = { ...createNewCard(now), status: 'learning' };
      added++;
    }
    if (added) this.save();
    return added;
  }

  submitReview(char: string, grade: FsrsGrade, now = Date.now()): LearnCard {
    if (!validChar(char)) throw new Error('Ký tự không hợp lệ.');
    const card = reviewCard(this.getCard(char) ?? createNewCard(now), grade, now);
    this.cards[char] = card;
    this.save();
    return card;
  }

  setNote(char: string, note: string): void {
    if (!validChar(char)) return;
    const text = trimNote(note);
    const previous = this.getCard(char);
    if (!text && (!previous || previous.status === 'unseen')) return;
    const now = Date.now();
    const card: LearnCard = { ...(previous ?? createNewCard(now)), updatedAt: now };
    if (card.status === 'unseen') card.status = 'learning';
    if (text) card.note = text;
    else delete card.note;
    this.cards[char] = card;
    this.save();
  }

  setShowDots(value: boolean): void {
    this.showDots = value;
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(DOTS, value ? '1' : '0');
    } catch {
      this.storageError = 'Không lưu được tùy chọn hiển thị.';
    }
  }

  exportJSON(): string {
    return JSON.stringify({ version: 1, cards: this.cards } satisfies LearnBackup);
  }

  importJSON(raw: string, allowedChars?: Set<string>): ImportResult {
    const entries = parseBackup(raw);
    if (!entries) return { ok: false, imported: 0, skipped: 0, error: invalidBackup };
    let imported = 0;
    let skipped = 0;
    for (const [char, value] of Object.entries(entries)) {
      const card = readCard(value);
      if (!validChar(char) || (allowedChars && !allowedChars.has(char)) || !card
        || (this.getCard(char)?.updatedAt ?? -1) >= card.updatedAt) {
        skipped++;
        continue;
      }
      this.cards[char] = card;
      imported++;
    }
    if (imported) this.save();
    return { ok: true, imported, skipped };
  }

  get dueChars(): string[] {
    const now = Date.now();
    return Object.keys(this.cards)
      .filter(char => this.cards[char].status !== 'unseen' && this.cards[char].due <= now)
      .sort((a, b) => this.cards[a].due - this.cards[b].due);
  }

  get dueCount(): number {
    return this.dueChars.length;
  }

  get knownSet(): Set<string> {
    return new Set(Object.keys(this.cards).filter(char => this.cards[char].status === 'known'));
  }

  get learningSet(): Set<string> {
    return new Set(Object.keys(this.cards).filter(char => this.cards[char].status === 'learning'));
  }

  get trackedCount(): number {
    return Object.values(this.cards).filter(card => card.status !== 'unseen').length;
  }
}

export const learnProgress = new LearnProgress();
