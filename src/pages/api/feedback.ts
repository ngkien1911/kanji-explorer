import type { APIRoute } from 'astro';
import { checkRateLimit, getClientIp, isAllowedOrigin, readJsonObject } from '@/lib/apiGuard';
import { createAnonServerClient } from '@/lib/supabase';

export const prerender = false;

const VALID_CATEGORIES = new Set(['hanviet', 'meaning', 'level', 'vocab', 'other']);

export const POST: APIRoute = async ({ request, url }) => {
  if (!isAllowedOrigin(request, url)) {
    return new Response(JSON.stringify({ error: 'Nguồn gửi yêu cầu không hợp lệ.' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    });
  }

  const rate = checkRateLimit('feedback', getClientIp(request), 8, 60_000);
  if (!rate.ok) {
    return new Response(JSON.stringify({ error: 'Bạn gửi góp ý quá nhanh. Vui lòng thử lại sau ít phút.' }), {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'retry-after': String(rate.retryAfterSec),
      },
    });
  }

  const parsed = await readJsonObject(request, 8192);
  if (!parsed.ok) {
    const error = parsed.status === 413 ? 'Nội dung gửi lên quá lớn.' : 'Dữ liệu JSON không hợp lệ.';
    return new Response(JSON.stringify({ error }), {
      status: parsed.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  const body = parsed.data;

  // Honeypot anti-spam trap: silently accept bot submissions
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  const category = typeof body.category === 'string' ? body.category : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const kanjiId = typeof body.kanji_id === 'string' ? body.kanji_id.trim().slice(0, 16) : null;
  const character = typeof body.character === 'string' ? body.character.trim().slice(0, 4) : null;
  const pagePath = typeof body.page_path === 'string' ? body.page_path.trim().slice(0, 200) : null;

  if (!VALID_CATEGORIES.has(category)) {
    return new Response(JSON.stringify({ error: 'Loại góp ý không hợp lệ.' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (message.length < 3 || message.length > 2000) {
    return new Response(JSON.stringify({ error: 'Nội dung góp ý phải từ 3 đến 2.000 ký tự.' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const client = createAnonServerClient();
  if (!client) {
    return new Response(
      JSON.stringify({
        error: 'Hệ thống góp ý chưa được kết nối Supabase (chưa cấu hình .env).',
      }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }

  const { error } = await client.from('feedback').insert({
    kanji_id: kanjiId || null,
    character: character || null,
    category,
    message,
    page_path: pagePath || null,
    status: 'new',
  });

  if (error) {
    return new Response(JSON.stringify({ error: 'Không thể lưu góp ý lúc này.' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
};
