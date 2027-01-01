import type { StrokeMatchResult, StrokePoint } from './types.ts';

function distance(a: StrokePoint, b: StrokePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polylineLength(points: StrokePoint[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
  return length;
}

export function resamplePolyline(points: StrokePoint[], count = 24): StrokePoint[] {
  if (!points.length || count < 1) return [];
  if (count === 1) return [points[0]];
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  }
  const total = lengths[lengths.length - 1];
  if (!total) return Array.from({ length: count }, () => ({ ...points[0] }));

  let end = 1;
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return points[0];
    if (i === count - 1) return points[points.length - 1];
    const target = total * i / (count - 1);
    while (lengths[end] < target) end++;
    const t = (target - lengths[end - 1]) / (lengths[end] - lengths[end - 1]);
    const a = points[end - 1], b = points[end];
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  });
}

function appendCubic(
  points: StrokePoint[], a: StrokePoint, b: StrokePoint, c: StrokePoint, d: StrokePoint,
): void {
  const polygon = distance(a, b) + distance(b, c) + distance(c, d);
  const steps = Math.min(48, 16 + Math.ceil((polygon - distance(a, d)) / 4));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const coordinate = (k: 'x' | 'y') =>
      u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k];
    points.push({ x: coordinate('x'), y: coordinate('y') });
  }
}

// KanjiVG encodes a single pen stroke per path. Commands can repeat implicitly.
export function sampleSvgPathD(d: string, count = 24): StrokePoint[] {
  const tokens = d.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const points: StrokePoint[] = [];
  let current = { x: 0, y: 0 };
  let origin = current;
  let control: StrokePoint | null = null;
  let command = '';
  let i = 0;
  const number = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) command = tokens[i++];
    const op = command.toUpperCase();
    const relative = command !== op;
    const x = relative ? current.x : 0, y = relative ? current.y : 0;
    const point = (): StrokePoint => ({ x: x + number(), y: y + number() });
    let next: StrokePoint;
    if (op === 'C' || op === 'S') {
      const first: StrokePoint = op === 'C' ? point() : control
        ? { x: 2 * current.x - control.x, y: 2 * current.y - control.y }
        : current;
      control = point();
      next = point();
      appendCubic(points, current, first, control, next);
    } else {
      control = null;
      switch (op) {
        case 'M':
          origin = next = point();
          command = relative ? 'l' : 'L';
          break;
        case 'L': next = point(); break;
        case 'H': next = { x: x + number(), y: current.y }; break;
        case 'V': next = { x: current.x, y: y + number() }; break;
        case 'Z':
          next = origin;
          command = '';
          break;
        default: return [];
      }
      points.push(next);
    }
    if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) return [];
    current = next;
  }
  return resamplePolyline(points, count);
}

export function sampleSvgPathElement(el: SVGPathElement, count = 24): StrokePoint[] {
  try {
    const length = el.getTotalLength();
    if (length > 0) {
      return Array.from({ length: count }, (_, i) => {
        const { x, y } = el.getPointAtLength(length * i / Math.max(1, count - 1));
        return { x, y };
      });
    }
  } catch {
    // Detached SVGs may not provide geometry.
  }
  return sampleSvgPathD(el.getAttribute('d') ?? '', count);
}

export function matchStroke(
  userPoints: StrokePoint[], referencePoints: StrokePoint[], isTouch = false,
): StrokeMatchResult {
  const tol = isTouch ? 1.25 : 1;
  const reject = (reason: NonNullable<StrokeMatchResult['reason']>): StrokeMatchResult =>
    ({ ok: false, reason, score: 0 });
  const userLen = polylineLength(userPoints);
  if (userLen < 6) return reject('tap');
  const refLen = polylineLength(referencePoints);
  if (!refLen || !Number.isFinite(userLen) || !Number.isFinite(refLen)) return reject('length');

  const user = resamplePolyline(userPoints);
  const ref = resamplePolyline(referencePoints);
  const last = ref.length - 1;
  if (distance(user[0], ref[0]) > 14 * tol) return reject('start');
  if (distance(user[last], ref[last]) > 14 * tol) return reject('end');
  const ratio = userLen / refLen;
  if (ratio < 0.45 || ratio > 2) return reject('length');

  const refChord = distance(ref[0], ref[last]);
  const userChord = distance(user[0], user[last]);
  const dot = (user[last].x - user[0].x) * (ref[last].x - ref[0].x)
    + (user[last].y - user[0].y) * (ref[last].y - ref[0].y);
  const minCos = refChord < 16 ? 0.15 : 0.5;
  if (!refChord || !userChord || dot / (refChord * userChord) < minCos) return reject('direction');

  const mean = user.reduce((sum, point, i) => sum + distance(point, ref[i]), 0) / ref.length;
  if (mean > 9 * tol) return reject('distance');
  return { ok: true, score: 1 - mean / (9 * tol) };
}
