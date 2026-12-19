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

  const statusFilter = url.searchParams.get('status') || '';
  let query = auth.client
    .from('feedback')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (VALID_STATUSES.has(statusFilter)) {
    query = query.eq('status', statusFilter);
  }

  const { data, error } = await query;
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ items: data ?? [] }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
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
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ item: data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};
