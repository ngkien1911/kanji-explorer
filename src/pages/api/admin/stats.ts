import type { APIRoute } from 'astro';
import { verifyAdmin } from '@/lib/supabase';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const auth = await verifyAdmin(request);
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status,
      headers: { 'content-type': 'application/json' },
    });
  }

  const { client } = auth;
  const [dailyRes, topKanjiRes, topMissRes, fbStatusRes] = await Promise.all([
    client.from('v_daily_traffic').select('*'),
    client.from('v_top_kanji').select('*'),
    client.from('v_top_search_misses').select('*'),
    client.from('feedback').select('status, category'),
  ]);

  const daily = dailyRes.data ?? [];
  const totals = daily.reduce(
    (acc, row) => ({
      page_views: acc.page_views + Number(row.page_views || 0),
      kanji_opens: acc.kanji_opens + Number(row.kanji_opens || 0),
      searches: acc.searches + Number(row.searches || 0),
      search_misses: acc.search_misses + Number(row.search_misses || 0),
    }),
    { page_views: 0, kanji_opens: 0, searches: 0, search_misses: 0 },
  );

  const feedbackCounts = { new: 0, reviewed: 0, fixed: 0, dismissed: 0, total: 0 };
  for (const row of fbStatusRes.data ?? []) {
    feedbackCounts.total += 1;
    if (row.status in feedbackCounts) {
      feedbackCounts[row.status as keyof typeof feedbackCounts] += 1;
    }
  }

  return new Response(
    JSON.stringify({
      email: auth.email,
      totals,
      daily,
      topKanji: topKanjiRes.data ?? [],
      topMisses: topMissRes.data ?? [],
      feedbackCounts,
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    },
  );
};
