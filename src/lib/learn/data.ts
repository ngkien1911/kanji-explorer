import type { ComponentChip, KanjiDetail } from '../types.ts';
import type { PhoneticFamily, PhoneticFamilyTuple, SimilarPayload } from './types.ts';

let familiesPromise: Promise<PhoneticFamily[]> | null = null;
let similarPromise: Promise<SimilarPayload> | null = null;

async function loadBundle<T>(file: string): Promise<T> {
  const response = await fetch('/data/learn/' + file);
  if (!response.ok) throw new Error('Không tải được ' + file);
  return response.json();
}

export function loadPhoneticFamilies(): Promise<PhoneticFamily[]> {
  return familiesPromise ??= loadBundle<PhoneticFamilyTuple[]>('families.json')
    .then(rows => rows.map(([id, on, chars, matchCount]) => {
      const members = [...chars];
      const totalCount = members.length;
      return { id, on, members, matchCount, totalCount, ratio: matchCount / totalCount };
    }))
    .catch(error => {
      familiesPromise = null;
      throw error;
    });
}

export function loadSimilarData(): Promise<SimilarPayload> {
  return similarPromise ??= loadBundle<SimilarPayload>('similar.json').catch(error => {
    similarPromise = null;
    throw error;
  });
}

export function getFamiliesForChar(char: string, families: PhoneticFamily[]): PhoneticFamily[] {
  return families.filter(family => family.members.includes(char));
}

export function getLookalikesForChar(char: string, similar: SimilarPayload | null): string[] {
  return [...(similar?.pairs[char] ?? '')];
}

function diffChip(id: string, ids: number[], segments: ComponentChip['segments'] = []): ComponentChip {
  return { id, name: 'Khác biệt', title: 'Nét khác biệt', ids, segments };
}

function combine(id: string, chips: ComponentChip[]): ComponentChip | null {
  if (!chips.length) return null;
  if (chips.length === 1) return chips[0];
  const ids = [...new Set(chips.flatMap(chip => chip.ids))].sort((a, b) => a - b);
  return diffChip(id, ids, chips.flatMap(chip => chip.segments));
}

export function computeStrokeDiffChips(
  charA: string, detailA: KanjiDetail | null, charB: string, detailB: KanjiDetail | null,
  overrides: SimilarPayload['overrides'] = {},
): { diffA: ComponentChip | null; diffB: ComponentChip | null; sharedLabels: string[] } {
  const direct = overrides[charA + '|' + charB];
  const reverse = overrides[charB + '|' + charA];
  if (direct || reverse) {
    return {
      diffA: diffChip('diff-a', direct?.[0] ?? reverse[1]),
      diffB: diffChip('diff-b', direct?.[1] ?? reverse[0]),
      sharedLabels: [],
    };
  }
  if (!detailA || !detailB) return { diffA: null, diffB: null, sharedLabels: [] };

  const a = detailA.chips.filter(chip => chip.id !== 'extra');
  const b = detailB.chips.filter(chip => chip.id !== 'extra');
  const uniqueA: ComponentChip[] = [];
  const shared = new Set<string>();
  // Consume matches once so repeated components can still differ in multiplicity.
  for (const chip of a) {
    const index = b.findIndex(other => other.id === chip.id);
    if (index < 0) uniqueA.push(chip);
    else {
      shared.add(chip.name);
      b.splice(index, 1);
    }
  }
  if (!uniqueA.length && !b.length) {
    const extraA = detailA.chips.filter(chip => chip.id === 'extra');
    const extraB = detailB.chips.filter(chip => chip.id === 'extra');
    if (JSON.stringify(extraA) !== JSON.stringify(extraB)) {
      uniqueA.push(...extraA);
      b.push(...extraB);
    }
  }
  return { diffA: combine('diff-a', uniqueA), diffB: combine('diff-b', b), sharedLabels: [...shared] };
}
