import { readFileSync } from 'node:fs';
import type { APIRoute, GetStaticPaths } from 'astro';
import { PAGE_SIZE, sortByScale } from '@/lib/search';
import type { IndexPayload, KanjiDetail } from '@/lib/types';

// Build one small request per default grid page from the same dictionary as
// the per-character loader. Filtered lists and deep links still use chunks.
export const getStaticPaths = (() => {
  const { kanji }: IndexPayload = JSON.parse(readFileSync('public/data/index.json', 'utf8'));
  kanji.sort((a, b) => sortByScale(a, b, 'jlpt'));
  const details: Record<string, KanjiDetail> = {};
  for (let i = 0; i < 64; i++) {
    const bucket = i.toString(16).padStart(2, '0');
    Object.assign(details, JSON.parse(readFileSync('public/data/chunks/' + bucket + '.json', 'utf8')));
  }
  return Array.from({ length: Math.ceil(kanji.length / PAGE_SIZE) }, (_, page) => {
    const entries = kanji.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    return {
      params: { page: String(page) },
      props: { records: Object.fromEntries(entries.map(({ k }) => [k, details[k]])) },
    };
  });
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => Response.json(props.records);
