import { readFileSync } from 'node:fs';
import type { APIRoute, GetStaticPaths } from 'astro';
import type { KanjiDetail } from '@/lib/types';

// Keep the same dictionary source as the page bundles, but serve only the
// selected character on deep links, filtered grids and related cards.
export const getStaticPaths = (() => {
  return Array.from({ length: 64 }, (_, i) => {
    const bucket = i.toString(16).padStart(2, '0');
    const rows: Record<string, KanjiDetail> = JSON.parse(
      readFileSync(`public/data/chunks/${bucket}.json`, 'utf8'),
    );
    return Object.entries(rows).map(([char, detail]) => ({
      params: { code: char.codePointAt(0)!.toString(16) },
      props: { detail },
    }));
  }).flat();
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => Response.json(props.detail);
