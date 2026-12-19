<script lang="ts">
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

  interface DailyRow {
    day: string;
    page_views: number;
    kanji_opens: number;
    searches: number;
    search_misses: number;
  }

  interface FeedbackItem {
    id: string;
    created_at: string;
    kanji_id: string | null;
    character: string | null;
    category: string;
    message: string;
    status: 'new' | 'reviewed' | 'fixed' | 'dismissed';
    admin_note: string | null;
  }

  let totals = $state({ page_views: 0, kanji_opens: 0, searches: 0, search_misses: 0 });
  let daily = $state<DailyRow[]>([]);
  let topKanji = $state<{ kanji_char: string; opens: number }[]>([]);
  let topMisses = $state<{ query: string; misses: number }[]>([]);
  let feedbackCounts = $state({ new: 0, reviewed: 0, fixed: 0, dismissed: 0, total: 0 });
  let feedbackItems = $state<FeedbackItem[]>([]);
  let statusFilter = $state('all');
  let copyNotice = $state('');

  const SAMPLE_DAILY: DailyRow[] = Array.from({ length: 14 }, (_, i) => ({
    day: `2026-12-${String(i + 6).padStart(2, '0')}`,
    page_views: 42 + ((i * 19) % 75),
    kanji_opens: 110 + ((i * 31) % 140),
    searches: 54 + ((i * 17) % 60),
    search_misses: 3 + ((i * 7) % 9),
  }));

  function loadPreview() {
    previewMode = true;
    totals = { page_views: 1184, kanji_opens: 2630, searches: 942, search_misses: 76 };
    daily = SAMPLE_DAILY;
    topKanji = [
      { kanji_char: '日', opens: 192 },
      { kanji_char: '水', opens: 146 },
      { kanji_char: '愛', opens: 131 },
      { kanji_char: '誰', opens: 118 },
      { kanji_char: '貼', opens: 96 },
    ];
    topMisses = [
      { query: 'sushi', misses: 14 },
      { query: 'lập trình', misses: 9 },
      { query: 'trà sữa', misses: 7 },
    ];
    feedbackCounts = { new: 2, reviewed: 1, fixed: 4, dismissed: 0, total: 7 };
    feedbackItems = [
      {
        id: 'sample-1',
        created_at: new Date().toISOString(),
        kanji_id: 'U+72AC',
        character: '犬',
        category: 'level',
        message: 'Chữ 犬 thường xuất hiện trong giáo trình N5 hiện đại, nên xem xét hạ từ N4 xuống N5.',
        status: 'new',
        admin_note: null,
      },
      {
        id: 'sample-2',
        created_at: new Date().toISOString(),
        kanji_id: 'U+65E5',
        character: '日',
        category: 'vocab',
        message: 'Nên thêm ghi chú đọc đặc biệt cho 今日 (きょう).',
        status: 'reviewed',
        admin_note: 'Đã đánh dấu xem xét',
      },
    ];
  }

  async function fetchDashboard() {
    if (!token) return;
    loading = true;
    authMsg = '';
    try {
      const [statsRes, fbRes] = await Promise.all([
        fetch('/api/admin/stats', { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`/api/admin/feedback${statusFilter !== 'all' ? `?status=${statusFilter}` : ''}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      const statsJson = await statsRes.json();
      const fbJson = await fbRes.json();
      if (!statsRes.ok) {
        authMsg = statsJson.error || 'Không có quyền truy cập dashboard.';
        return;
      }
      userEmail = statsJson.email;
      totals = statsJson.totals;
      daily = statsJson.daily;
      topKanji = statsJson.topKanji;
      topMisses = statsJson.topMisses;
      feedbackCounts = statsJson.feedbackCounts;
      feedbackItems = fbJson.items ?? [];
    } catch {
      authMsg = 'Lỗi mạng khi tải dữ liệu quản trị.';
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
    token = data.session.access_token;
    await fetchDashboard();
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
      options: { emailRedirectTo: `${window.location.origin}/admin` },
    });
    if (error) authMsg = error.message;
    else authOk = 'Đã gửi link đăng nhập vào email! Hãy mở hộp thư và bấm vào liên kết.';
    loading = false;
  }

  async function signOut() {
    await sb?.auth.signOut();
    token = '';
    userEmail = '';
    previewMode = false;
  }

  async function updateStatus(item: FeedbackItem, nextStatus: FeedbackItem['status']) {
    if (previewMode) {
      feedbackItems = feedbackItems.map((f) => (f.id === item.id ? { ...f, status: nextStatus } : f));
      return;
    }
    const res = await fetch('/api/admin/feedback', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ id: item.id, status: nextStatus }),
    });
    if (res.ok) {
      await fetchDashboard();
    }
  }

  async function copyOverrideSnippet(item: FeedbackItem) {
    const key = item.kanji_id || 'U+XXXX';
    const snippet = JSON.stringify(
      {
        [key]: {
          character: item.character || '',
          category: item.category,
          note: item.message,
          feedback_id: item.id,
        },
      },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(snippet);
      copyNotice = `Đã sao chép JSON cho ${item.character || key}`;
      window.setTimeout(() => (copyNotice = ''), 2500);
    } catch {
      copyNotice = 'Không truy cập được clipboard.';
    }
  }

  const maxDaily = $derived(Math.max(1, ...daily.map((d) => Math.max(d.page_views, d.kanji_opens))));
  const filteredFeedback = $derived(
    statusFilter === 'all' ? feedbackItems : feedbackItems.filter((f) => f.status === statusFilter),
  );

  onMount(async () => {
    if (!configured) return;
    sb = createClient(supabaseUrl, supabaseAnonKey);
    const { data } = await sb.auth.getSession();
    if (data.session) {
      token = data.session.access_token;
      await fetchDashboard();
    }
  });
</script>

<div class="admin-shell">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:22px;flex-wrap:wrap">
    <div>
      <h1 style="margin:0;font-size:28px;letter-spacing:-0.02em">
        Dashboard Quản trị {#if previewMode}<span class="status-pill new" style="vertical-align:middle">Dữ liệu mẫu</span>{/if}
      </h1>
      <p style="margin:4px 0 0;color:var(--muted)">
        Theo dõi traffic, từ khóa tìm không thấy và xử lý góp ý từ người dùng.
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
        <li>Điền <code>PUBLIC_SUPABASE_URL</code>, <code>PUBLIC_SUPABASE_ANON_KEY</code>, <code>SUPABASE_SERVICE_ROLE_KEY</code> và <code>ADMIN_EMAILS</code> vào <code>.env</code> (hoặc Vercel Environment Variables).</li>
        <li>Tạo tài khoản admin trong Supabase Auth trùng email trong <code>ADMIN_EMAILS</code>.</li>
      </ol>
      <button type="button" class="primary-btn" onclick={loadPreview}>Xem trước giao diện bằng dữ liệu mẫu</button>
    </section>
  {:else if !token && !previewMode}
    <section class="seo-card" style="max-width:440px">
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
    </section>
  {:else}
    <div class="kpi-grid">
      <div class="kpi-card">
        <small>Lượt xem trang (30 ngày)</small>
        <strong>{totals.page_views.toLocaleString('vi-VN')}</strong>
      </div>
      <div class="kpi-card">
        <small>Lượt mở chi tiết Kanji</small>
        <strong>{totals.kanji_opens.toLocaleString('vi-VN')}</strong>
      </div>
      <div class="kpi-card">
        <small>Tìm không thấy kết quả</small>
        <strong>{totals.search_misses.toLocaleString('vi-VN')}</strong>
      </div>
      <div class="kpi-card">
        <small>Góp ý mới chờ duyệt</small>
        <strong>{feedbackCounts.new}</strong>
      </div>
    </div>

    <section class="seo-card">
      <h2 style="margin:0 0 14px;font-size:18px">Traffic theo ngày (Lượt mở Kanji)</h2>
      {#if !daily.length}
        <p style="color:var(--muted)">Chưa có dữ liệu traffic.</p>
      {:else}
        <svg viewBox={`0 0 ${Math.max(400, daily.length * 46)} 180`} style="width:100%;height:180px;display:block" role="img" aria-label="Biểu đồ traffic theo ngày">
          {#each daily as row, idx}
            {@const x = idx * 46 + 12}
            {@const h = Math.max(4, Math.round((row.kanji_opens / maxDaily) * 130))}
            <rect {x} y={145 - h} width="26" height={h} rx="6" fill="#116ca9" opacity="0.88">
              <title>{row.day}: {row.kanji_opens} mở chữ, {row.page_views} lượt xem</title>
            </rect>
            <text x={x + 13} y="166" text-anchor="middle" font-size="10" fill="#50616d">
              {row.day.slice(5)}
            </text>
          {/each}
        </svg>
      {/if}
    </section>

    <div class="admin-grid-2">
      <section class="seo-card" style="margin-bottom:0">
        <h2 style="margin:0 0 10px;font-size:17px">Top Kanji được xem nhiều</h2>
        <table class="admin-table">
          <thead><tr><th>Chữ</th><th>Lượt mở</th></tr></thead>
          <tbody>
            {#each topKanji as row}
              <tr>
                <td><a href={`/kanji/${encodeURIComponent(row.kanji_char)}`} style="font-family:var(--jp);font-size:20px;font-weight:700;text-decoration:none">{row.kanji_char}</a></td>
                <td style="font-family:var(--mono)">{row.opens}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>

      <section class="seo-card" style="margin-bottom:0">
        <h2 style="margin:0 0 10px;font-size:17px">Top từ khóa tìm không thấy</h2>
        <table class="admin-table">
          <thead><tr><th>Từ khóa</th><th>Số lần</th></tr></thead>
          <tbody>
            {#if !topMisses.length}
              <tr><td colspan="2" style="color:var(--muted)">Chưa có từ khóa rỗng.</td></tr>
            {:else}
              {#each topMisses as row}
                <tr>
                  <td>{row.query}</td>
                  <td style="font-family:var(--mono)">{row.misses}</td>
                </tr>
              {/each}
            {/if}
          </tbody>
        </table>
      </section>
    </div>

    <section class="seo-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap">
        <h2 style="margin:0;font-size:18px">Hộp thư góp ý ({filteredFeedback.length})</h2>
        <div style="display:flex;gap:8px;align-items:center">
          {#if copyNotice}
            <span style="font-size:12px;color:#166534;font-weight:600">{copyNotice}</span>
          {/if}
          <select bind:value={statusFilter} onchange={() => !previewMode && fetchDashboard()} style="padding:6px 10px;border-radius:8px;border:1px solid var(--rule);background:#fff">
            <option value="all">Tất cả</option>
            <option value="new">Mới</option>
            <option value="reviewed">Đã xem</option>
            <option value="fixed">Đã sửa</option>
            <option value="dismissed">Bỏ qua</option>
          </select>
        </div>
      </div>

      <table class="admin-table">
        <thead>
          <tr><th>Chữ</th><th>Loại</th><th>Nội dung</th><th>Trạng thái</th><th>Hành động</th></tr>
        </thead>
        <tbody>
          {#if !filteredFeedback.length}
            <tr><td colspan="5" style="color:var(--muted)">Chưa có góp ý nào.</td></tr>
          {:else}
            {#each filteredFeedback as item}
              <tr>
                <td style="font-family:var(--jp);font-size:20px;font-weight:700">{item.character || '—'}</td>
                <td>{item.category}</td>
                <td>{item.message}</td>
                <td><span class="status-pill {item.status}">{item.status}</span></td>
                <td style="display:flex;gap:6px;flex-wrap:wrap">
                  <button type="button" class="mini-link" onclick={() => updateStatus(item, 'reviewed')}>Đã xem</button>
                  <button type="button" class="mini-link" onclick={() => updateStatus(item, 'fixed')}>Đã sửa</button>
                  <button type="button" class="mini-link" onclick={() => copyOverrideSnippet(item)}>Copy JSON</button>
                </td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </section>
  {/if}
</div>
