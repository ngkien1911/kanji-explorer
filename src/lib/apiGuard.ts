const rateLimitStore = new Map<string, number[]>();
const MAX_STORE_SIZE = 5000;

export function isAllowedOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  if (!origin || !origin.trim()) return true;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  if (originUrl.origin === url.origin) return true;

  const configuredSite = (process.env.PUBLIC_SITE_URL || import.meta.env.PUBLIC_SITE_URL || '').trim();
  if (configuredSite) {
    try {
      if (originUrl.origin === new URL(configuredSite).origin) return true;
    } catch {
      // Ignore invalid PUBLIC_SITE_URL
    }
  }

  return false;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

export function checkRateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const storeKey = `${bucket}:${key}`;
  const existing = rateLimitStore.get(storeKey) ?? [];
  const recent = existing.filter((ts) => now - ts < windowMs);

  if (recent.length >= limit) {
    rateLimitStore.set(storeKey, recent);
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
    return { ok: false, retryAfterSec };
  }

  if (!rateLimitStore.has(storeKey) && rateLimitStore.size > MAX_STORE_SIZE) {
    // Prune oldest inserted keys first to keep memory bounded
    const toDelete = rateLimitStore.size - MAX_STORE_SIZE + 500;
    let deleted = 0;
    for (const k of rateLimitStore.keys()) {
      rateLimitStore.delete(k);
      deleted++;
      if (deleted >= toDelete) break;
    }
  }

  recent.push(now);
  rateLimitStore.set(storeKey, recent);
  return { ok: true, retryAfterSec: 0 };
}

export async function readJsonObject(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: 400 | 413 }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400 };
  }

  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    return { ok: false, status: 413 };
  }

  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400 };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400 };
  }
}
