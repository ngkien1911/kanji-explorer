import { readFileSync } from 'node:fs';
import type { APIRoute, GetStaticPaths } from 'astro';
import { getSsgData } from '@/lib/ssg';
import { sortByScale } from '@/lib/search';
import type { ComponentMeta, SsgKanji } from '@/lib/types';

// Cover the first screen plus a scroll margin. Keep all chips so a card
// reused under a different component always has the correct highlights.
export const getStaticPaths = (() => {
  const { exact }: ComponentMeta = JSON.parse(readFileSync('public/data/components-meta.json', 'utf8'));
  const byChar = new Map(getSsgData().kanji.map(d => [d.k, d]));
  return Object.entries(exact).map(([id, chars]) => {
    const entries = [...chars]
      .map(k => byChar.get(k))
      .filter((d): d is SsgKanji => !!d)
      .sort((a, b) => sortByScale(a, b, 'jlpt'))
      .slice(0, 33);
    const cards = Object.fromEntries(entries.map(({ k, paths, chips }) => [k, { paths, chips }]));
    return { params: { id }, props: { cards } };
  });
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => Response.json(props.cards);
