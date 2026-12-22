-- Kanji Explorer Web — Supabase Schema (Hardened Analytics + User Feedback)
-- Áp dụng qua Supabase migration hoặc SQL Editor.

create extension if not exists pgcrypto;

-- 1. Schema nội bộ private (không phơi bày ra Data API) cho danh sách Admin
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.admins (
  email text primary key
);

-- Thêm email quản trị của bạn vào bảng này trước khi dùng trang /admin:
-- insert into private.admins (email)
-- values ('admin@example.com')
-- on conflict (email) do nothing;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.admins a
    join auth.users u on lower(u.email) = lower(a.email)
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
  );
$$;

grant usage on schema private to authenticated;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

-- 2. Hộp thư góp ý / báo lỗi từ người dùng
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kanji_id text check (kanji_id is null or char_length(kanji_id) <= 16),
  character text check (character is null or char_length(character) <= 4),
  category text not null check (category in ('hanviet', 'meaning', 'level', 'vocab', 'other')),
  message text not null check (char_length(message) between 3 and 2000),
  page_path text check (page_path is null or char_length(page_path) <= 200),
  status text not null default 'new' check (status in ('new', 'reviewed', 'fixed', 'dismissed')),
  admin_note text check (admin_note is null or char_length(admin_note) <= 1000)
);

create index if not exists idx_feedback_created_at on public.feedback (created_at desc);
create index if not exists idx_feedback_status on public.feedback (status);

-- 3. Sự kiện đo lường traffic & tìm kiếm ẩn danh (không lưu PII / IP)
create table if not exists public.analytics_events (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  event_type text not null check (event_type in ('page_view', 'kanji_open', 'search', 'search_miss')),
  kanji_char text check (kanji_char is null or char_length(kanji_char) <= 4),
  query text check (query is null or char_length(query) <= 80),
  path text check (path is null or char_length(path) <= 200),
  referrer_host text check (referrer_host is null or char_length(referrer_host) <= 120)
);

create index if not exists idx_events_created_at on public.analytics_events (created_at desc);
create index if not exists idx_events_type_created on public.analytics_events (event_type, created_at desc);
create index if not exists idx_events_kanji on public.analytics_events (kanji_char) where kanji_char is not null;
create index if not exists idx_events_query on public.analytics_events (query) where query is not null;

-- 4. Row Level Security (RLS) chặt chẽ
alter table public.feedback enable row level security;
alter table public.analytics_events enable row level security;

drop policy if exists "Allow anon insert feedback" on public.feedback;
create policy "Allow anon insert feedback"
  on public.feedback
  for insert
  to anon, authenticated
  with check (
    status = 'new'
    and category in ('hanviet', 'meaning', 'level', 'vocab', 'other')
    and char_length(message) between 3 and 2000
  );

drop policy if exists "Allow admin select feedback" on public.feedback;
create policy "Allow admin select feedback"
  on public.feedback
  for select
  to authenticated
  using ((select private.is_admin()));

drop policy if exists "Allow admin update feedback" on public.feedback;
create policy "Allow admin update feedback"
  on public.feedback
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Allow anon insert analytics" on public.analytics_events;
create policy "Allow anon insert analytics"
  on public.analytics_events
  for insert
  to anon, authenticated
  with check (
    event_type in ('page_view', 'kanji_open', 'search', 'search_miss')
  );

drop policy if exists "Allow admin select analytics" on public.analytics_events;
create policy "Allow admin select analytics"
  on public.analytics_events
  for select
  to authenticated
  using ((select private.is_admin()));

-- Quyền Data API tối thiểu theo nguyên tắc least-privilege
grant insert on public.feedback, public.analytics_events to anon, authenticated;
grant usage, select on sequence public.analytics_events_id_seq to anon, authenticated;
grant select, update on public.feedback to authenticated;
grant select on public.analytics_events to authenticated;

-- 5. Views hỗ trợ Dashboard quản trị (bật security_invoker để tuân thủ RLS)
create or replace view public.v_daily_traffic
with (security_invoker = true) as
select
  date_trunc('day', created_at)::date as day,
  count(*) filter (where event_type = 'page_view') as page_views,
  count(*) filter (where event_type = 'kanji_open') as kanji_opens,
  count(*) filter (where event_type = 'search') as searches,
  count(*) filter (where event_type = 'search_miss') as search_misses
from public.analytics_events
where created_at >= now() - interval '30 days'
group by 1
order by 1 asc;

create or replace view public.v_top_kanji
with (security_invoker = true) as
select
  kanji_char,
  count(*) as opens
from public.analytics_events
where event_type = 'kanji_open'
  and kanji_char is not null
  and created_at >= now() - interval '30 days'
group by 1
order by 2 desc
limit 20;

create or replace view public.v_top_search_misses
with (security_invoker = true) as
select
  lower(trim(query)) as query,
  count(*) as misses
from public.analytics_events
where event_type = 'search_miss'
  and query is not null
  and trim(query) <> ''
  and created_at >= now() - interval '30 days'
group by 1
order by 2 desc
limit 20;

revoke all on public.v_daily_traffic, public.v_top_kanji, public.v_top_search_misses from public, anon;
grant select on public.v_daily_traffic, public.v_top_kanji, public.v_top_search_misses to authenticated;

-- 6. (Tùy chọn) Tự động dọn dữ liệu analytics_events cũ hơn 90 ngày bằng pg_cron hoặc lịch chạy thủ công:
-- create extension if not exists pg_cron;
-- select cron.schedule(
--   'prune-analytics-events-90d',
--   '0 3 * * *',
--   $$delete from public.analytics_events where created_at < now() - interval '90 days'$$
-- );
