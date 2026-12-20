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
  const [daily, kanji, misses, recent] = await Promise.all([
    client.from('v_daily_traffic').select('*'),
    client.from('v_top_kanji').select('*'),
    client.from('v_top_search_misses').select('*'),
    client.from('analytics_events').select('path,referrer_host')
      .eq('event_type', 'page_view').gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString())
      .order('created_at', { ascending: false }).limit(1000),
  ]);
  const headers = { 'cache-control': 'no-store' };
  if ([daily, kanji, misses, recent].some(r => r.error)) {
    return Response.json({ error: 'Không tải được thống kê. Kiểm tra quyền đọc và các view Supabase.' },
      { status: 500, headers });
  }

  function rank(labels: string[]) {
    const counts = new Map<string, number>();
    for (const label of labels) counts.set(label, (counts.get(label) || 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
  }
  const views = recent.data ?? [];
  const hostname = new URL(request.url).hostname;
  return Response.json({
    email: auth.email,
    daily: daily.data,
    topKanji: kanji.data,
    topMisses: misses.data,
    sampleSize: views.length,
    pages: rank(views.map(({ path }) => {
      try { return decodeURI(path || '/'); } catch { return path; }
    })),
    sources: rank(views.map(({ referrer_host: host }) =>
      host === 'internal' || host === hostname ? 'Nội bộ' : host || 'Trực tiếp / không rõ')),
  }, { headers });
};
