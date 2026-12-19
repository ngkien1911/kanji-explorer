import fs from 'node:fs';
import path from 'node:path';
import type { SsgPayload } from './types';

let cached: SsgPayload | null = null;

export function getSsgData(): SsgPayload {
  if (!cached) {
    const file = path.resolve(process.cwd(), 'src/data/ssg.json');
    cached = JSON.parse(fs.readFileSync(file, 'utf-8')) as SsgPayload;
  }
  return cached;
}
