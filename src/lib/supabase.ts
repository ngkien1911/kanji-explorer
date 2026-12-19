import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export function getPublicSupabaseConfig() {
  const url = (import.meta.env.PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = (import.meta.env.PUBLIC_SUPABASE_ANON_KEY || '').trim();
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
  };
}

export function getServerSupabaseConfig() {
  const url = (process.env.PUBLIC_SUPABASE_URL || import.meta.env.PUBLIC_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || import.meta.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.PUBLIC_SUPABASE_ANON_KEY || import.meta.env.PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const adminEmails = String(process.env.ADMIN_EMAILS || import.meta.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s: string) => s.trim().toLowerCase())
    .filter(Boolean);
  return {
    url,
    serviceKey,
    anonKey,
    adminEmails,
    configured: Boolean(url && (serviceKey || anonKey)),
    adminReady: Boolean(url && (serviceKey || anonKey) && adminEmails.length > 0),
  };
}

export function createServiceClient(): SupabaseClient | null {
  const { url, serviceKey } = getServerSupabaseConfig();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function createAnonServerClient(): SupabaseClient | null {
  const { url, anonKey, serviceKey } = getServerSupabaseConfig();
  const key = serviceKey || anonKey;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function verifyAdmin(request: Request): Promise<
  | { ok: true; email: string; client: SupabaseClient }
  | { ok: false; status: number; error: string }
> {
  const cfg = getServerSupabaseConfig();
  if (!cfg.adminReady) {
    return {
      ok: false,
      status: 503,
      error: 'Chưa cấu hình đầy đủ PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY hoặc ADMIN_EMAILS trên máy chủ.',
    };
  }
  const auth = request.headers.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: 'Thiếu token xác thực quản trị viên.' };
  }
  const token = match[1];
  const serviceClient = createServiceClient();
  const client =
    serviceClient ??
    createClient(cfg.url, cfg.anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user?.email) {
    return { ok: false, status: 401, error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' };
  }
  const email = data.user.email.toLowerCase();
  if (!cfg.adminEmails.includes(email)) {
    return { ok: false, status: 403, error: 'Tài khoản này không có quyền truy cập trang quản trị.' };
  }
  return { ok: true, email, client };
}
