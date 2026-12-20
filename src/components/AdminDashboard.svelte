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
  let showPassword = $state(false);
  let authTab = $state<'password' | 'magic'>('password');
  let authMsg = $state('');
  let authOk = $state('');
  let loading = $state(false);
  let previewMode = $state(false);

  // Set / change password bar inside dashboard (or auto-opened on PASSWORD_RECOVERY)
  let showPwdPanel = $state(false);
  let recoveryMode = $state(false);
  let newPassword = $state('');
  let confirmPassword = $state('');
  let showNewPassword = $state(false);
  let pwdBusy = $state(false);
  let pwdMsg = $state('');
  let pwdOk = $state('');

  const dev = import.meta.env.DEV;
  let traffic = $state(false);
  let report = $state<Report>();
  let statsError = $state('');

  function formatAuthError(message: string): string {
    const m = (message || '').toLowerCase();
    if (m.includes('invalid login credentials')) {
      return 'Email hoặc mật khẩu chưa đúng. Nếu tài khoản vừa được mời và chưa đặt mật khẩu, hãy dùng "Đặt / quên mật khẩu qua Email" hoặc tab Magic Link.';
    }
    if (m.includes('email rate limit exceeded')) {
      return 'Supabase tạm giới hạn số lần gửi email (thường ~1 giờ). Hãy đăng nhập bằng mật khẩu hoặc thử gửi lại email sau.';
    }
    if (m.includes('email not confirmed')) {
      return 'Email này chưa được xác nhận. Vui lòng kiểm tra hộp thư để xác nhận trước khi đăng nhập.';
    }
    if (m.includes('signups not allowed for otp')) {
      return 'Tài khoản này chưa tồn tại trên Supabase Authentication. Hãy tạo/mời user trước.';
    }
    if (m.includes('password should be at least')) {
      return 'Mật khẩu quá ngắn. Vui lòng nhập tối thiểu 8 ký tự.';
    }
    if (m.includes('same_password') || m.includes('should be different from the old password')) {
      return 'Mật khẩu mới cần khác mật khẩu hiện tại.';
    }
    return message || 'Đăng nhập không thành công.';
  }

  function loadPreview() {
    previewMode = true;
    report = previewReport();
  }

  function showTraffic() {
    traffic = true;
    if (!report && !loading) void fetchDashboard();
  }

  function switchAuthTab(next: 'password' | 'magic') {
    authTab = next;
    authMsg = '';
    authOk = '';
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
      authMsg = formatAuthError(error?.message || '');
      loading = false;
      return;
    }
    passwordInput = '';
    token = data.session.access_token;
    userEmail = data.session.user.email || '';
    loading = false;
  }

  async function sendMagicLink(e?: SubmitEvent) {
    e?.preventDefault();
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
    if (error) authMsg = formatAuthError(error.message);
    else authOk = 'Đã gửi link đăng nhập vào email. Hãy mở hộp thư và bấm vào liên kết.';
    loading = false;
  }

  async function sendPasswordReset() {
    if (!sb) return;
    const email = emailInput.trim();
    if (!email) {
      authMsg = 'Vui lòng nhập email quản trị trước khi yêu cầu đặt lại mật khẩu.';
      authOk = '';
      return;
    }
    loading = true;
    authMsg = '';
    authOk = '';
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/admin`,
    });
    if (error) authMsg = formatAuthError(error.message);
    else authOk = 'Đã gửi email đặt / khôi phục mật khẩu. Bấm liên kết trong email để tạo mật khẩu mới tại /admin.';
    loading = false;
  }

  async function updatePassword(e: SubmitEvent) {
    e.preventDefault();
    if (!sb || pwdBusy) return;
    pwdMsg = '';
    pwdOk = '';
    if (newPassword.length < 8) {
      pwdMsg = 'Mật khẩu mới cần tối thiểu 8 ký tự.';
      return;
    }
    if (newPassword !== confirmPassword) {
      pwdMsg = 'Hai lần nhập mật khẩu chưa khớp nhau.';
      return;
    }
    pwdBusy = true;
    const { error } = await sb.auth.updateUser({ password: newPassword });
    pwdBusy = false;
    if (error) {
      pwdMsg = formatAuthError(error.message);
      return;
    }
    newPassword = '';
    confirmPassword = '';
    recoveryMode = false;
    pwdOk = 'Đã lưu mật khẩu mới thành công. Từ lần sau bạn có thể đăng nhập trực tiếp bằng email và mật khẩu này.';
  }

  function togglePwdPanel() {
    showPwdPanel = !showPwdPanel;
    pwdMsg = '';
    pwdOk = '';
    if (!showPwdPanel) {
      newPassword = '';
      confirmPassword = '';
      recoveryMode = false;
    }
  }

  async function signOut() {
    const wasPreview = previewMode;
    token = userEmail = passwordInput = authMsg = authOk = '';
    newPassword = confirmPassword = pwdMsg = pwdOk = '';
    showPwdPanel = false;
    recoveryMode = false;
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
    showPwdPanel = false;
    recoveryMode = false;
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
        showPwdPanel = false;
        recoveryMode = false;
      } else if (session && !previewMode) {
        if (session.user.email !== userEmail) {
          report = undefined;
          traffic = false;
          statsError = '';
        }
        token = session.access_token;
        userEmail = session.user.email || '';
        if (event === 'PASSWORD_RECOVERY') {
          recoveryMode = true;
          showPwdPanel = true;
          pwdMsg = '';
          pwdOk = '';
        }
        if (window.location.hash && /(?:access_token|refresh_token|type=)/.test(window.location.hash)) {
          window.history.replaceState(null, '', window.location.pathname);
        }
      }
    });
    return () => data.subscription.unsubscribe();
  });
</script>

<div class="admin-shell">
  {#if !configured && !previewMode}
    <header class="sw-bar">
      <div class="sw-brand">
        <span class="sw-mark" aria-hidden="true"></span>
        <span class="sw-wordmark">KANJI EXPLORER</span>
        <span class="sw-jp" lang="ja">管理システム</span>
      </div>
      <div class="sw-meta">00 / CONFIGURATION</div>
      <a class="sw-link" href="/">← Về từ điển</a>
    </header>
    <main class="sw-unconfig">
      <section class="seo-card" style="max-width:640px;width:100%">
        <p class="sw-kicker">00 / THIẾT LẬP MÔI TRƯỜNG</p>
        <h1 class="sw-h2">Chưa cấu hình biến môi trường Supabase</h1>
        <p class="sw-copy">
          Trang từ điển tĩnh và tìm kiếm vẫn hoạt động 100% bình thường. Để bật lưu traffic và hộp thư góp ý thật:
        </p>
        <ol class="sw-steps">
          <li>Tạo dự án miễn phí trên Supabase và chạy tệp <code>supabase/schema.sql</code> trong SQL Editor.</li>
          <li>Điền <code>PUBLIC_SUPABASE_URL</code>, <code>PUBLIC_SUPABASE_ANON_KEY</code>, và <code>ADMIN_EMAILS</code> vào <code>.env</code> (hoặc Vercel Environment Variables).</li>
          <li>Tạo tài khoản admin trong Supabase Auth trùng email trong <code>ADMIN_EMAILS</code> và bảng <code>private.admins</code>.</li>
        </ol>
        <button type="button" class="primary-btn" onclick={loadPreview}>Xem trước giao diện bằng dữ liệu mẫu</button>
      </section>
    </main>
  {:else if !userEmail && !previewMode}
    <div class="sw-login">
      <header class="sw-bar">
        <div class="sw-brand">
          <span class="sw-mark" aria-hidden="true"></span>
          <span class="sw-wordmark">KANJI EXPLORER</span>
          <span class="sw-jp" lang="ja">管理システム</span>
        </div>
        <div class="sw-meta">01 / AUTHENTICATION · <span lang="ja">認証</span></div>
        <a class="sw-link" href="/">← Về từ điển</a>
      </header>

      <main class="sw-split">
        <section class="sw-specimen" aria-label="Giới thiệu trang quản trị">
          <div class="sw-spec-top">
            <span>ISSUE 01</span>
            <span>ADMIN CONSOLE</span>
            <span>SUPABASE</span>
          </div>

          <div class="sw-spec-body">
            <div class="sw-hero-lockup">
              <div class="sw-kanji" lang="ja" aria-hidden="true">管</div>
              <div class="sw-title-col">
                <p class="sw-kicker">BẢNG ĐIỀU KHIỂN BIÊN TẬP</p>
                <h1 class="sw-display">Quản trị<br />Kanji Explorer</h1>
                <p class="sw-lead">
                  Theo dõi lưu lượng tra cứu thời gian thực, xử lý góp ý của người học và kiểm soát dữ liệu từ điển 2.383 chữ Kanji.
                </p>
              </div>
            </div>
            <div class="sw-rail" lang="ja" aria-hidden="true">漢字辞書・管理画面</div>
          </div>

          <div class="sw-spec-index">
            <div class="sw-idx-item">
              <span class="sw-idx-num">01</span>
              <strong>2.383 CHỮ</strong>
              <small>Dữ liệu JLPT &amp; Hán Việt</small>
            </div>
            <div class="sw-idx-item">
              <span class="sw-idx-num">02</span>
              <strong>HỘP THƯ GÓP Ý</strong>
              <small>Phân loại &amp; cập nhật trạng thái</small>
            </div>
            <div class="sw-idx-item">
              <span class="sw-idx-num">03</span>
              <strong>LƯU LƯỢNG 30 NGÀY</strong>
              <small>Lượt xem, mở chữ &amp; tìm kiếm</small>
            </div>
          </div>
        </section>

        <section class="sw-auth-pane" aria-label="Đăng nhập quản trị viên">
          <div class="sw-auth-inner">
            <p class="sw-kicker">01 / ĐĂNG NHẬP</p>
            <h2 class="sw-auth-heading">Đăng nhập quản trị viên</h2>

            <div class="sw-tabs" role="tablist" aria-label="Phương thức đăng nhập">
              <button
                type="button"
                role="tab"
                class="sw-tab"
                aria-selected={authTab === 'password'}
                onclick={() => switchAuthTab('password')}
              >
                Mật khẩu
              </button>
              <button
                type="button"
                role="tab"
                class="sw-tab"
                aria-selected={authTab === 'magic'}
                onclick={() => switchAuthTab('magic')}
              >
                Magic Link
              </button>
            </div>

            {#if authTab === 'password'}
              <form class="sw-form" onsubmit={signIn}>
                <div class="sw-field">
                  <label for="adm-email">Email quản trị</label>
                  <input
                    id="adm-email"
                    type="email"
                    bind:value={emailInput}
                    required
                    autocomplete="email"
                    placeholder="admin@example.com"
                  />
                </div>

                <div class="sw-field">
                  <label for="adm-pass">Mật khẩu</label>
                  <div class="sw-pwd-wrap">
                    <input
                      id="adm-pass"
                      type={showPassword ? 'text' : 'password'}
                      bind:value={passwordInput}
                      required
                      autocomplete="current-password"
                      placeholder="Nhập mật khẩu"
                    />
                    <button
                      type="button"
                      class="sw-pwd-toggle"
                      onclick={() => showPassword = !showPassword}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    >
                      {showPassword ? 'Ẩn' : 'Hiện'}
                    </button>
                  </div>
                </div>

                {#if authMsg}
                  <div class="sw-alert err" role="alert">{authMsg}</div>
                {/if}
                {#if authOk}
                  <div class="sw-alert ok" role="status">{authOk}</div>
                {/if}

                <button type="submit" class="sw-submit" disabled={loading}>
                  {loading ? 'Đang xác thực…' : 'Đăng nhập'}
                </button>

                <div class="sw-aux">
                  <button
                    type="button"
                    class="sw-text-btn"
                    disabled={loading}
                    onclick={sendPasswordReset}
                  >
                    Đặt / quên mật khẩu qua Email
                  </button>
                </div>

                <p class="sw-footnote">
                  Tài khoản vừa được mời chưa có mật khẩu? Dùng <strong>Đặt / quên mật khẩu qua Email</strong> hoặc tab <strong>Magic Link</strong> 1 lần, sau đó bạn có thể đặt mật khẩu cố định ngay trong trang quản trị.
                </p>
              </form>
            {:else}
              <form class="sw-form" onsubmit={sendMagicLink}>
                <div class="sw-field">
                  <label for="adm-magic-email">Email quản trị</label>
                  <input
                    id="adm-magic-email"
                    type="email"
                    bind:value={emailInput}
                    required
                    autocomplete="email"
                    placeholder="admin@example.com"
                  />
                </div>

                {#if authMsg}
                  <div class="sw-alert err" role="alert">{authMsg}</div>
                {/if}
                {#if authOk}
                  <div class="sw-alert ok" role="status">{authOk}</div>
                {/if}

                <button type="submit" class="sw-submit" disabled={loading}>
                  {loading ? 'Đang gửi email…' : 'Gửi Magic Link qua Email'}
                </button>

                <p class="sw-footnote">
                  Supabase chỉ gửi liên kết tới các email đã được cấp quyền trong hệ thống. Nếu gặp giới hạn tần suất gửi email, hãy chuyển sang tab <strong>Mật khẩu</strong>.
                </p>
              </form>
            {/if}

            {#if dev && !token}
              <button
                type="button"
                class="secondary-btn sw-preview-btn"
                disabled={loading}
                onclick={loadPreview}
              >
                Xem thử với dữ liệu mẫu
              </button>
            {/if}
          </div>
        </section>
      </main>
    </div>
  {:else}
    <header class="sw-masthead">
      <div class="sw-mast-left">
        <div class="sw-brand">
          <span class="sw-mark" aria-hidden="true"></span>
          <span class="sw-wordmark">KANJI EXPLORER</span>
          <span class="sw-jp" lang="ja">管理</span>
          {#if previewMode}
            <span class="status-pill new">Dữ liệu mẫu</span>
          {/if}
        </div>

        <nav class="sw-nav" aria-label="Quản trị">
          <button
            type="button"
            class="sw-nav-btn"
            aria-pressed={!traffic}
            onclick={() => traffic = false}
          >
            <span class="sw-nav-num">01</span> Hộp thư góp ý
          </button>
          <button
            type="button"
            class="sw-nav-btn"
            aria-pressed={traffic}
            onclick={showTraffic}
          >
            <span class="sw-nav-num">02</span> Lưu lượng truy cập
          </button>
        </nav>
      </div>

      <div class="sw-mast-right">
        {#if userEmail}
          <span class="sw-user-email">{userEmail}</span>
        {/if}
        {#if !previewMode}
          <button type="button" class="secondary-btn" onclick={togglePwdPanel}>
            {showPwdPanel ? 'Đóng đổi mật khẩu' : 'Đổi mật khẩu'}
          </button>
        {/if}
        <button type="button" class="secondary-btn" onclick={signOut}>Thoát</button>
        <a class="secondary-btn" href="/">← Về từ điển</a>
      </div>
    </header>

    {#if showPwdPanel && !previewMode}
      <section class="sw-pwd-bar" aria-label="Đặt hoặc đổi mật khẩu quản trị">
        <form class="sw-pwd-bar-form" onsubmit={updatePassword}>
          <div class="sw-pwd-bar-intro">
            <span class="sw-kicker">{recoveryMode ? 'KHÔI PHỤC MẬT KHẨU' : 'BẢO MẬT TÀI KHOẢN'}</span>
            <strong>{recoveryMode ? 'Tạo mật khẩu mới cho tài khoản của bạn' : 'Đặt / đổi mật khẩu đăng nhập'}</strong>
          </div>
          <div class="sw-pwd-bar-inputs">
            <div class="sw-pwd-wrap">
              <input
                type={showNewPassword ? 'text' : 'password'}
                bind:value={newPassword}
                minlength="8"
                required
                autocomplete="new-password"
                placeholder="Mật khẩu mới (≥ 8 ký tự)"
                aria-label="Mật khẩu mới"
              />
              <button
                type="button"
                class="sw-pwd-toggle"
                onclick={() => showNewPassword = !showNewPassword}
                aria-label={showNewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showNewPassword ? 'Ẩn' : 'Hiện'}
              </button>
            </div>
            <input
              type={showNewPassword ? 'text' : 'password'}
              bind:value={confirmPassword}
              minlength="8"
              required
              autocomplete="new-password"
              placeholder="Nhập lại mật khẩu"
              aria-label="Nhập lại mật khẩu"
            />
            <button type="submit" class="primary-btn" disabled={pwdBusy}>
              {pwdBusy ? 'Đang lưu…' : 'Lưu mật khẩu'}
            </button>
            <button type="button" class="secondary-btn" onclick={togglePwdPanel}>Đóng</button>
          </div>
        </form>
        {#if pwdMsg}
          <div class="sw-alert err sw-pwd-feedback" role="alert">{pwdMsg}</div>
        {/if}
        {#if pwdOk}
          <div class="sw-alert ok sw-pwd-feedback" role="status">{pwdOk}</div>
        {/if}
      </section>
    {/if}

    <main class="sw-workspace">
      {#key userEmail}
        <div hidden={traffic}><FeedbackInbox {token} preview={previewMode} {requestLogin} /></div>
      {/key}
      {#if traffic}
        {#if statsError}<div class="sw-alert err" role="alert" style="margin-bottom:16px">{statsError}</div>{/if}
        {#if report}
          <Traffic {report} {loading} refresh={previewMode ? loadPreview : fetchDashboard} />
        {:else}
          <button class="secondary-btn" disabled={loading} onclick={fetchDashboard}>
            {loading ? 'Đang tải…' : 'Thử lại'}
          </button>
        {/if}
      {/if}
    </main>
  {/if}
</div>

<style>
  /* Top hairline bar (shared by login + unconfigured) */
  .sw-bar {
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 clamp(16px, 3vw, 32px);
    border-bottom: 1px solid #111214;
    background: #fbfaf7;
    flex-shrink: 0;
  }

  .sw-brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .sw-mark {
    width: 9px;
    height: 9px;
    background: #c8281e;
    display: inline-block;
    flex-shrink: 0;
  }

  .sw-wordmark {
    font: 800 12px/1 var(--ui);
    letter-spacing: 0.14em;
    white-space: nowrap;
  }

  .sw-jp {
    font: 700 11.5px/1 var(--jp);
    color: #575a60;
    letter-spacing: 0.08em;
    border-left: 1px solid rgba(17, 18, 20, 0.22);
    padding-left: 10px;
    white-space: nowrap;
  }

  .sw-meta {
    font: 600 11px/1 var(--mono);
    letter-spacing: 0.1em;
    color: #575a60;
    text-transform: uppercase;
  }

  .sw-link {
    font: 600 12px/1 var(--mono);
    text-decoration: none;
    letter-spacing: 0.04em;
    white-space: nowrap;
    padding: 6px 0;
    border-bottom: 1px solid transparent;
  }

  .sw-link:hover {
    color: #c8281e;
    border-bottom-color: #c8281e;
  }

  /* Full-screen login split */
  .sw-login {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    background: #f4f3ef;
    color: #111214;
  }

  .sw-split {
    flex: 1;
    display: grid;
    grid-template-columns: 1.25fr 0.95fr;
    min-height: calc(100dvh - 48px);
  }

  /* Left editorial specimen */
  .sw-specimen {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 32px;
    padding: clamp(24px, 3.8vw, 56px);
    border-right: 1px solid #111214;
    background:
      linear-gradient(to right, rgba(17, 18, 20, 0.045) 1px, transparent 1px) 0 0 / 80px 80px,
      linear-gradient(to bottom, rgba(17, 18, 20, 0.045) 1px, transparent 1px) 0 0 / 80px 80px,
      #f4f3ef;
    overflow: hidden;
  }

  .sw-spec-top {
    display: flex;
    align-items: center;
    gap: 18px;
    flex-wrap: wrap;
    font: 600 11px/1 var(--mono);
    letter-spacing: 0.14em;
    color: #575a60;
    padding-bottom: 14px;
    border-bottom: 1px solid rgba(17, 18, 20, 0.16);
  }

  .sw-spec-body {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    margin: auto 0;
    padding: 20px 0;
  }

  .sw-hero-lockup {
    display: flex;
    align-items: flex-end;
    gap: clamp(20px, 3vw, 44px);
    min-width: 0;
  }

  .sw-kanji {
    font: 700 clamp(120px, 16vw, 224px)/0.86 var(--jp);
    color: #111214;
    letter-spacing: -0.04em;
    user-select: none;
    flex-shrink: 0;
    position: relative;
  }

  .sw-kanji::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: -10px;
    width: 42%;
    height: 4px;
    background: #c8281e;
  }

  .sw-title-col {
    min-width: 0;
    max-width: 420px;
  }

  .sw-kicker {
    margin: 0 0 10px;
    font: 600 11px/1.2 var(--mono);
    letter-spacing: 0.14em;
    color: #c8281e;
    text-transform: uppercase;
  }

  .sw-display {
    margin: 0;
    font: 800 clamp(34px, 4.2vw, 60px)/1.02 var(--ui);
    letter-spacing: -0.045em;
    color: #111214;
  }

  .sw-lead {
    margin: 16px 0 0;
    font: 500 14.5px/1.6 var(--ui);
    color: #46494f;
    max-width: 38ch;
  }

  .sw-rail {
    writing-mode: vertical-rl;
    text-orientation: upright;
    font: 500 13px/1 var(--jp);
    letter-spacing: 0.36em;
    color: rgba(17, 18, 20, 0.42);
    border-left: 1px solid rgba(17, 18, 20, 0.18);
    padding-left: 14px;
    user-select: none;
    flex-shrink: 0;
  }

  .sw-spec-index {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border-top: 1px solid #111214;
    padding-top: 16px;
    gap: 16px;
  }

  .sw-idx-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sw-idx-num {
    font: 600 11px/1 var(--mono);
    color: #c8281e;
    letter-spacing: 0.08em;
  }

  .sw-idx-item strong {
    font: 800 12.5px/1.2 var(--ui);
    letter-spacing: 0.06em;
    color: #111214;
  }

  .sw-idx-item small {
    font: 500 12px/1.4 var(--ui);
    color: #575a60;
  }

  /* Right auth pane */
  .sw-auth-pane {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: clamp(28px, 4vw, 64px);
    background: #fbfaf7;
  }

  .sw-auth-inner {
    width: 100%;
    max-width: 400px;
  }

  .sw-auth-heading {
    margin: 0 0 24px;
    font: 800 clamp(24px, 2.4vw, 30px)/1.12 var(--ui);
    letter-spacing: -0.03em;
    color: #111214;
  }

  .sw-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-bottom: 1px solid rgba(17, 18, 20, 0.18);
    margin-bottom: 24px;
  }

  .sw-tab {
    padding: 10px 4px 12px;
    font: 700 13px/1 var(--ui);
    letter-spacing: 0.02em;
    color: #575a60;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    text-align: center;
    transition: color 0.15s ease, border-color 0.15s ease;
  }

  .sw-tab:hover {
    color: #111214;
  }

  .sw-tab[aria-selected='true'] {
    color: #111214;
    border-bottom-color: #c8281e;
  }

  .sw-form {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .sw-field {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .sw-field label {
    font: 600 11.5px/1 var(--mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #111214;
  }

  .sw-field input,
  .sw-pwd-bar-inputs input {
    width: 100%;
    height: 44px;
    padding: 0 12px;
    border: 1px solid rgba(17, 18, 20, 0.28);
    border-radius: 2px;
    background: #fff;
    color: #111214;
    font: 500 14px/1.2 var(--ui);
    transition: border-color 0.15s ease;
  }

  .sw-field input:focus,
  .sw-pwd-bar-inputs input:focus {
    outline: none;
    border-color: #111214;
    box-shadow: inset 0 -2px 0 #c8281e;
  }

  .sw-pwd-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .sw-pwd-wrap input {
    padding-right: 58px;
  }

  .sw-pwd-toggle {
    position: absolute;
    right: 6px;
    height: 30px;
    padding: 0 8px;
    font: 600 11px/1 var(--mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #575a60;
    border-radius: 2px;
  }

  .sw-pwd-toggle:hover {
    color: #111214;
    background: rgba(17, 18, 20, 0.06);
  }

  .sw-submit {
    width: 100%;
    height: 46px;
    background: #111214;
    color: #f4f3ef;
    border: 1px solid #111214;
    border-radius: 2px;
    font: 700 13.5px/1 var(--ui);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .sw-submit:hover:not(:disabled) {
    background: #c8281e;
    border-color: #c8281e;
  }

  .sw-submit:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .sw-aux {
    display: flex;
    justify-content: flex-start;
  }

  .sw-text-btn {
    padding: 2px 0;
    font: 600 12.5px/1.2 var(--ui);
    color: #111214;
    border-bottom: 1px solid rgba(17, 18, 20, 0.35);
  }

  .sw-text-btn:hover:not(:disabled) {
    color: #c8281e;
    border-bottom-color: #c8281e;
  }

  .sw-alert {
    padding: 11px 13px;
    border-radius: 2px;
    font: 500 13px/1.5 var(--ui);
    border: 1px solid;
  }

  .sw-alert.err {
    background: #fff4f2;
    border-color: #c8281e;
    color: #8f1d16;
  }

  .sw-alert.ok {
    background: #f2f8f4;
    border-color: #1f6b43;
    color: #174f32;
  }

  .sw-footnote {
    margin: 4px 0 0;
    padding-top: 14px;
    border-top: 1px solid rgba(17, 18, 20, 0.12);
    font: 500 12px/1.55 var(--ui);
    color: #575a60;
  }

  .sw-preview-btn {
    width: 100%;
    margin-top: 18px;
  }

  /* Unconfigured */
  .sw-unconfig {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: clamp(24px, 4vw, 48px);
  }

  .sw-h2 {
    margin: 0 0 12px;
    font: 800 26px/1.15 var(--ui);
    letter-spacing: -0.03em;
  }

  .sw-copy {
    color: #575a60;
    line-height: 1.6;
  }

  .sw-steps {
    line-height: 1.9;
    padding-left: 20px;
    margin: 14px 0 22px;
  }

  /* Authenticated full-screen masthead */
  .sw-masthead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    padding: 0 clamp(16px, 2.8vw, 36px);
    min-height: 58px;
    background: #fbfaf7;
    border-bottom: 1px solid #111214;
  }

  .sw-mast-left {
    display: flex;
    align-items: center;
    gap: clamp(16px, 3vw, 36px);
    flex-wrap: wrap;
  }

  .sw-nav {
    display: flex;
    align-items: stretch;
    gap: 4px;
  }

  .sw-nav-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 58px;
    padding: 0 14px;
    font: 700 13px/1 var(--ui);
    color: #575a60;
    border-bottom: 2px solid transparent;
    transition: color 0.15s ease, border-color 0.15s ease;
  }

  .sw-nav-btn:hover {
    color: #111214;
  }

  .sw-nav-btn[aria-pressed='true'] {
    color: #111214;
    border-bottom-color: #c8281e;
  }

  .sw-nav-num {
    font: 600 11px/1 var(--mono);
    color: #c8281e;
  }

  .sw-mast-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 8px 0;
  }

  .sw-user-email {
    font: 600 12px/1 var(--mono);
    color: #575a60;
    margin-right: 4px;
  }

  /* Inline set / change password bar */
  .sw-pwd-bar {
    padding: 18px clamp(16px, 2.8vw, 36px);
    background: #eceae3;
    border-bottom: 1px solid #111214;
  }

  .sw-pwd-bar-form {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }

  .sw-pwd-bar-intro {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sw-pwd-bar-intro .sw-kicker {
    margin: 0;
  }

  .sw-pwd-bar-intro strong {
    font: 700 14px/1.2 var(--ui);
  }

  .sw-pwd-bar-inputs {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .sw-pwd-bar-inputs input {
    width: 220px;
    height: 38px;
  }

  .sw-pwd-feedback {
    margin-top: 12px;
  }

  /* Main workspace */
  .sw-workspace {
    flex: 1;
    width: 100%;
    padding: clamp(20px, 2.8vw, 36px);
  }

  /* Responsive */
  @media (max-width: 960px) {
    .sw-meta {
      display: none;
    }
    .sw-split {
      grid-template-columns: 1fr;
    }
    .sw-specimen {
      border-right: 0;
      border-bottom: 1px solid #111214;
      gap: 24px;
    }
    .sw-rail {
      display: none;
    }
    .sw-kanji {
      font-size: clamp(88px, 22vw, 132px);
    }
    .sw-auth-pane {
      padding: 32px 20px 44px;
    }
    .sw-auth-inner {
      max-width: 440px;
    }
  }

  @media (max-width: 600px) {
    .sw-hero-lockup {
      flex-direction: column;
      align-items: flex-start;
      gap: 16px;
    }
    .sw-spec-index {
      grid-template-columns: 1fr;
      gap: 12px;
    }
    .sw-nav-btn {
      height: 44px;
      padding: 0 10px;
    }
    .sw-pwd-bar-inputs {
      width: 100%;
    }
    .sw-pwd-bar-inputs .sw-pwd-wrap,
    .sw-pwd-bar-inputs input {
      width: 100%;
    }
  }
</style>
