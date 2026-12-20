import type { APIRoute } from 'astro';
import { verifyAdmin } from '@/lib/supabase';

export const prerender = false;

const VALID_STATUSES = new Set(['new', 'reviewed', 'fixed', 'dismissed']);

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await verifyAdmin(request);
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status,
      headers: { 'content-type': 'application/json' },
    });
  }

  const params = url.searchParams;
  const status = params.get('status') || '';
  const category = params.get('category') || '';
  const page = Math.max(1, Math.min(1000000, Math.trunc(Number(params.get('page'))) || 1));
  const size = 10;
  const term = (params.get('q') || '').trim().slice(0, 100);
  const query = (head: boolean) => {
    let q = auth.client.from('feedback').select('*', { count: 'exact', head });
    if (category) q = q.eq('category', category);
    if (term) {
      // Quote the pattern for PostgREST's OR grammar, and match wildcards literally.
      const escaped = term.replace(/[\\%_]/g, '\\$&').replace(/[\\"]/g, '\\$&');
      const pattern = `"%${escaped}%"`;
      q = q.or(`character.ilike.${pattern},message.ilike.${pattern},admin_note.ilike.${pattern}`);
    }
    return q;
  };
  let rows = query(false).order('created_at', { ascending: false }).order('id')
    .range((page - 1) * size, page * size - 1);
  if (VALID_STATUSES.has(status)) rows = rows.eq('status', status);

  const statuses = [...VALID_STATUSES];
  const [result, counts] = await Promise.all([
    rows, Promise.all(statuses.map(key => query(true).eq('status', key))),
  ]);
  if (result.error || counts.some(c => c.error)) {
    return Response.json({ error: 'Không tải được góp ý. Vui lòng thử lại.' }, { status: 500 });
  }
  return Response.json({
    items: result.data,
    counts: Object.fromEntries(statuses.map((key, i) => [key, counts[i].count])),
    total: result.count, size, email: auth.email,
  }, { headers: { 'cache-control': 'no-store' } });
};

export const PATCH: APIRoute = async ({ request }) => {
  const auth = await verifyAdmin(request);
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status,
      headers: { 'content-type': 'application/json' },
    });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return new Response(JSON.stringify({ error: 'JSON không hợp lệ.' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const status = typeof body.status === 'string' ? body.status : '';
  const adminNote = typeof body.admin_note === 'string' ? body.admin_note.trim().slice(0, 1000) : undefined;

  if (!id || !VALID_STATUSES.has(status)) {
    return new Response(JSON.stringify({ error: 'Thiếu ID hoặc trạng thái không hợp lệ.' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const patch: Record<string, unknown> = { status };
  if (adminNote !== undefined) patch.admin_note = adminNote;

  const { data, error } = await auth.client
    .from('feedback')
    .update(patch)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    return new Response(JSON.stringify({ error: 'Không cập nhật được góp ý.' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ item: data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};
