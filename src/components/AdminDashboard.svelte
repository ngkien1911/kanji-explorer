<script lang="ts">
  import Traffic from './Traffic.svelte';
  import { previewReport, type Report } from '@/lib/traffic';
  import FeedbackInbox from './FeedbackInbox.svelte';
  import { onMount } from 'svelte';
  import { createClient, type SupabaseClient } from '@supabase/supabase-js';

  interface Props {
    supabaseUrl: string;
    supabaseAnonKey: string;
    configured: boolean;
  }

  let { supabaseUrl, supabaseAnonKey, configured }: Props = $props();

  let sb: SupabaseClient | null = null;
  let token = $state('');
  let userEmail = $state('');
  let emailInput = $state('');
  let passwordInput = $state('');
  let authMsg = $state('');
  let authOk = $state('');
  let loading = $state(false);
  let previewMode = $state(false);

  const dev = import.meta.env.DEV;
  let traffic = $state(false);
  let report = $state<Report>();
  let statsError = $state('');

  function loadPreview() {
    previewMode = true;
    report = previewReport();
  }

  function showTraffic() {
    traffic = true;
    if (!report && !loading) void fetchDashboard();
  }

  async function fetchDashboard() {
    if (!token) return;
    statsError = '';
    const session = token;
    loading = true;
    authMsg = '';
    try {
      const res = await fetch('/api/admin/stats', { headers: { Authorization: 'Bearer ' + session } });
      const json = await res.json();
      if (session !== token) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) return requestLogin(json.error);
        statsError = json.error || 'Không tải được thống kê.';
        return;
      }
      report = json;
    } catch {
      if (session !== token) return;
      statsError = 'Lỗi mạng khi tải thống kê.';
    } finally {
      loading = false;
    }
  }

  async function signIn(e: SubmitEvent) {
    e.preventDefault();
    if (!sb) return;
    loading = true;
    authMsg = '';
    authOk = '';
    const { data, error } = await sb.auth.signInWithPassword({
      email: emailInput.trim(),
      password: passwordInput,
    });
    if (error || !data.session) {
      authMsg = error?.message || 'Đăng nhập không thành công.';
      loading = false;
      return;
    }
    passwordInput = '';
    token = data.session.access_token;
    userEmail = data.session.user.email || '';
    loading = false;
  }

  async function sendMagicLink() {
    if (!sb) return;
    const email = emailInput.trim();
    if (!email) {
      authMsg = 'Vui lòng nhập email quản trị trước khi gửi Magic Link.';
      return;
    }
    loading = true;
    authMsg = '';
    authOk = '';
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/admin`, shouldCreateUser: false },
    });
    if (error) authMsg = error.message;
    else authOk = 'Đã gửi link đăng nhập vào email! Hãy mở hộp thư và bấm vào liên kết.';
    loading = false;
  }

  async function signOut() {
    const wasPreview = previewMode;
    token = userEmail = passwordInput = authMsg = authOk = '';
    previewMode = false;
    traffic = false;
    report = undefined;
    statsError = '';
    if (!wasPreview) await sb?.auth.signOut();
  }

  function requestLogin(message?: string) {
    traffic = false;
    statsError = '';
    report = undefined;
    token = userEmail = '';
    authMsg = message || 'Phiên quản trị không còn hiệu lực. Vui lòng đăng nhập lại.';
  }

  onMount(() => {
    if (!configured) return;
    sb = createClient(supabaseUrl, supabaseAnonKey);
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        token = userEmail = '';
        traffic = false;
        statsError = '';
        report = undefined;
      } else if (session && !previewMode) {
        if (session.user.email !== userEmail) {
          report = undefined;
          traffic = false;
          statsError = '';
        }
        token = session.access_token;
        userEmail = session.user.email || '';
      }
    });
    return () => data.subscription.unsubscribe();
  });
</script>

<div class="admin-shell">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:22px;flex-wrap:wrap">
    <div>
      <h1 style="margin:0;font-size:28px;letter-spacing:-0.02em">
        Quản trị Kanji Explorer {#if previewMode}<span class="status-pill new" style="vertical-align:middle">Dữ liệu mẫu</span>{/if}
      </h1>
      <p style="margin:4px 0 0;color:var(--muted)">
        Xem góp ý của người học và theo dõi hoạt động tra cứu.
      </p>
    </div>
    <div style="display:flex;gap:8px;align-items:center">
      {#if userEmail}
        <span style="font-size:13px;color:var(--muted)">{userEmail}</span>
      {/if}
      {#if token || previewMode}
        <button type="button" class="secondary-btn" onclick={signOut}>Thoát</button>
      {/if}
      <a class="secondary-btn" href="/">Về từ điển</a>
    </div>
  </div>

  {#if !configured && !previewMode}
    <section class="seo-card">
      <h2 style="margin:0 0 10px;font-size:20px">Chưa cấu hình biến môi trường Supabase</h2>
      <p style="color:var(--muted);line-height:1.6">
        Trang từ điển tĩnh và tìm kiếm vẫn hoạt động 100% bình thường. Để bật lưu traffic và hộp thư góp ý thật:
      </p>
      <ol style="line-height:1.9;padding-left:20px">
        <li>Tạo dự án miễn phí trên Supabase và chạy tệp <code>supabase/schema.sql</code> trong SQL Editor.</li>
        <li>Điền <code>PUBLIC_SUPABASE_URL</code>, <code>PUBLIC_SUPABASE_ANON_KEY</code>, và <code>ADMIN_EMAILS</code> vào <code>.env</code> (hoặc Vercel Environment Variables).</li>
        <li>Tạo tài khoản admin trong Supabase Auth trùng email trong <code>ADMIN_EMAILS</code> và bảng <code>private.admins</code>.</li>
      </ol>
      <button type="button" class="primary-btn" onclick={loadPreview}>Xem trước giao diện bằng dữ liệu mẫu</button>
    </section>
  {:else if !userEmail && !previewMode}
    <section class="seo-card" style="max-width:440px;margin:8vh auto 0">
      <h2 style="margin:0 0 12px;font-size:20px">Đăng nhập quản trị viên</h2>
      <form onsubmit={signIn}>
        <div class="modal-field">
          <label for="adm-email">Email</label>
          <input id="adm-email" type="email" bind:value={emailInput} required placeholder="admin@example.com" />
        </div>
        <div class="modal-field">
          <label for="adm-pass">Mật khẩu</label>
          <input id="adm-pass" type="password" bind:value={passwordInput} required />
        </div>
        {#if authMsg}
          <div class="modal-status err">{authMsg}</div>
        {/if}
        {#if authOk}
          <div class="modal-status ok">{authOk}</div>
        {/if}
        <div style="display:grid;gap:8px">
          <button type="submit" class="primary-btn" disabled={loading} style="width:100%">
            {loading ? 'Đang xử lý...' : 'Đăng nhập bằng mật khẩu'}
          </button>
          <button type="button" class="secondary-btn" disabled={loading} onclick={sendMagicLink} style="width:100%">
            Gửi Magic Link qua Email
          </button>
        </div>
      </form>
      {#if dev && !token}
        <button class="secondary-btn" style="width:100%;margin-top:16px" disabled={loading} onclick={loadPreview}>Xem thử với dữ liệu mẫu</button>
      {/if}
    </section>
  {:else}
    <nav aria-label="Quản trị">
      <button class={traffic ? 'secondary-btn' : 'primary-btn'} aria-pressed={!traffic} onclick={() => traffic = false}>Hộp thư góp ý</button>
      <button class={traffic ? 'primary-btn' : 'secondary-btn'} aria-pressed={traffic} onclick={showTraffic}>Lưu lượng truy cập</button>
    </nav>
    {#key userEmail}
      <div hidden={traffic}><FeedbackInbox {token} preview={previewMode} {requestLogin} /></div>
    {/key}
    {#if traffic}
      {#if statsError}<p role="alert">{statsError}</p>{/if}
      {#if report}
        <Traffic {report} {loading} refresh={previewMode ? loadPreview : fetchDashboard} />
      {:else}
        <button class="secondary-btn" disabled={loading} onclick={fetchDashboard}>{loading ? 'Đang tải…' : 'Thử lại'}</button>
      {/if}
    {/if}
  {/if}
</div>

<style>
  nav { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:20px; }
  [role=alert] { color:#a43126; }
</style>
