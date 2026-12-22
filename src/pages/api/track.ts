import type { APIRoute } from 'astro';
import { checkRateLimit, getClientIp, isAllowedOrigin, readJsonObject } from '@/lib/apiGuard';
import { createAnonServerClient } from '@/lib/supabase';

export const prerender = false;

const VALID_EVENTS = new Set(['page_view', 'kanji_open', 'search', 'search_miss']);

export const POST: APIRoute = async ({ request, url }) => {
  if (!isAllowedOrigin(request, url)) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    });
  }

  const rate = checkRateLimit('track', getClientIp(request), 120, 60_000);
  if (!rate.ok) {
    return new Response(JSON.stringify({ ok: false }), {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'retry-after': String(rate.retryAfterSec),
      },
    });
  }

  const parsed = await readJsonObject(request, 2048);
  if (!parsed.ok) {
    const error = parsed.status === 413 ? 'Payload too large' : 'Invalid JSON';
    return new Response(JSON.stringify({ error }), {
      status: parsed.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  const body = parsed.data;

  const eventType = typeof body.event_type === 'string' ? body.event_type : '';
  if (!VALID_EVENTS.has(eventType)) {
    return new Response(JSON.stringify({ error: 'Invalid event_type' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const client = createAnonServerClient();
  if (!client) {
    return new Response(JSON.stringify({ ok: false, skipped: 'supabase_unconfigured' }), {
      status: 202,
      headers: { 'content-type': 'application/json' },
    });
  }

  const kanjiChar = typeof body.kanji_char === 'string' ? body.kanji_char.trim().slice(0, 4) : null;
  const query = typeof body.query === 'string' ? body.query.trim().slice(0, 80) : null;
  const path = typeof body.path === 'string' ? body.path.trim().slice(0, 200) : null;
  const referrerHost = typeof body.referrer_host === 'string' ? body.referrer_host.trim().slice(0, 120) : null;

  const { error } = await client.from('analytics_events').insert({
    event_type: eventType,
    kanji_char: kanjiChar || null,
    query: eventType === 'search_miss' && query && !/@|\d{7}/.test(query) ? query : null,
    path: path || null,
    referrer_host: referrerHost || null,
  });

  if (error) return Response.json({ ok: false }, { status: 503 });
  return new Response(JSON.stringify({ ok: true }), {
    status: 202,
    headers: { 'content-type': 'application/json' },
  });
};
