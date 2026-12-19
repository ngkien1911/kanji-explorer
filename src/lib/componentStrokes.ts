import type { ComponentChip } from './types';

export function componentStrokePaths(chip: ComponentChip, paths: string[]) {
  return [
    ...chip.ids.map((n) => ({ n, start: 0, end: 1, d: paths[n - 1] })),
    ...chip.segments.map(([n, start, end]) => ({ n, start, end, d: paths[n - 1] })),
  ].filter((x) => Boolean(x.d));
}
