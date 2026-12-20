<script lang="ts">
  import { onMount } from 'svelte';

  let { token, preview, requestLogin }: { token: string; preview: boolean; requestLogin: (message?: string) => void } = $props();
  const states = { new: 'Mới', reviewed: 'Đã xem', fixed: 'Đã sửa', dismissed: 'Bỏ qua' };
  const topics: Record<string, string> = {
    meaning: 'Nghĩa tiếng Việt', hanviet: 'Âm Hán Việt', level: 'Cấp độ',
    vocab: 'Từ vựng và ví dụ', other: 'Giao diện và khác',
  };
  type Status = keyof typeof states;
  type Item = {
    id: string; character: string | null; kanji_id: string | null; category: string;
    message: string; status: Status; admin_note: string | null; created_at: string; page_path: string | null;
  };
  const keys = Object.keys(states) as Status[];
  const dates = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  let samples: Item[] = [];
  let counts = $state({ new: 0, reviewed: 0, fixed: 0, dismissed: 0 });
  let rows = $state<Item[]>([]);
  let active = $state<Item>();
  let note = $state('');
  let next = $state<Status>('new');
  let status = $state('');
  let category = $state('');
  let query = $state('');
  let term = $state('');
  let page = $state(1);
  let size = $state(10);
  let total = $state(0);
  let busy = $state(false);
  let error = $state('');
  let notice = $state('');
  const dirty = $derived(active && (next !== active.status || note !== (active.admin_note ?? '')));
  const all = $derived(Object.values(counts).reduce((a,b) => a+b, 0));

  function select(item?: Item) {
    active = item;
    note = item?.admin_note ?? '';
    next = item?.status ?? 'new';
  }
  function canLeave() {
    return !busy && (!dirty || confirm('Bỏ các thay đổi chưa lưu?'));
  }
  async function load(prefer = '') {
    busy = true;
    error = '';
    try {
      if (preview) {
        const matches = samples.filter(x => (!category || category === x.category) &&
          [x.character,x.message,x.admin_note].some(v => v?.toLowerCase().includes(term.toLowerCase())));
        for (const key of keys) counts[key] = matches.filter(x => x.status === key).length;
        rows = matches.filter(x => !status || x.status === status);
        total = rows.length;
      } else {
        const params = new URLSearchParams({ status, category, q: term, page: String(page) });
        const res = await fetch('/api/admin/feedback?' + params, { headers: { Authorization: 'Bearer ' + token } });
        const data = await res.json();
        if (res.status === 401 || res.status === 403) return requestLogin(data.error);
        if (!res.ok) throw new Error(data.error || 'Không tải được góp ý.');
        rows = data.items;
        counts = data.counts;
        total = data.total;
        size = data.size;
        if (!rows.length && page > 1) {
          page = Math.max(1, Math.ceil(total / size));
          return await load(prefer);
        }
      }
      select(rows.find(x => x.id === prefer) ?? rows[0]);
    } catch (e) {
      error = e instanceof Error ? e.message : 'Không tải được góp ý.';
      rows = [];
      total = 0;
      counts = { new: 0, reviewed: 0, fixed: 0, dismissed: 0 };
      select();
    } finally { busy = false; }
  }
  function filter(key = status, p = 1, topic = category, text = term) {
    if (!canLeave()) return;
    status = key;
    category = topic;
    term = query = text.trim();
    page = p;
    notice = '';
    void load(active?.id);
  }
  async function save() {
    if (!active || busy) return;
    busy = true;
    error = notice = '';
    const patch = { id: active.id, status: next, admin_note: note.trim() };
    try {
      if (preview) {
        samples = samples.map(x => x.id === patch.id ? { ...x, ...patch } : x);
      } else {
        const res = await fetch('/api/admin/feedback', {
          method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.status === 401 || res.status === 403) return requestLogin();
        if (!res.ok) throw new Error();
      }
      notice = preview ? 'Đã cập nhật bản mẫu.' : 'Đã lưu thay đổi.';
      await load(patch.id);
    } catch { error = 'Không lưu được. Kiểm tra kết nối và quyền quản trị rồi thử lại.'; }
    finally { busy = false; }
  }
  async function copy(item: Item) {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ [item.kanji_id || 'U+XXXX']: {
        character: item.character, category: item.category, note: item.message, feedback_id: item.id,
      } }, null, 2));
      notice = 'Đã sao chép JSON.';
    } catch { error = 'Không thể sao chép.'; }
  }
  function guardDraft(event: BeforeUnloadEvent) {
    if (dirty) event.preventDefault();
  }
  onMount(() => {
    if (preview) {
      samples = [
        ['文','vocab','Nên thêm ví dụ cho từ 文化 để phân biệt với 文学.','new'],
        ['田','meaning','Phần nghĩa khác đang lặp lại “Cánh đồng”.','new'],
        ['日','vocab','Bổ sung cách đọc đặc biệt của 今日 (きょう).','reviewed'],
        ['十','other','Mình muốn ẩn cách đọc để tự ôn từ vựng.','fixed'],
        ['犬','level','Nhờ kiểm tra lại cấp độ JLPT của chữ này.','dismissed'],
      ].map(([character,category,message,status],i) => ({
        character,category,message,status: status as Status,id: String(i),
        kanji_id: 'U+' + character.charCodeAt(0).toString(16).toUpperCase(),
        page_path: '/kanji/' + character, created_at: new Date(Date.now()-i*3600000).toISOString(), admin_note: null,
      }));
    }
    void load();
  });
</script>

<svelte:window onbeforeunload={guardDraft} />

<section class="inbox" aria-busy={busy}>
  <header>
    <h2>Hộp thư góp ý</h2>
    <button class="secondary-btn" disabled={busy} onclick={() => filter(status,page)}>↻ Làm mới</button>
  </header>
  <form class="tools" onsubmit={e => { e.preventDefault(); filter(status,1,category,query); }}>
    <input type="search" aria-label="Tìm góp ý" placeholder="Tìm Kanji, nội dung hoặc ghi chú…" maxlength="100" bind:value={query} disabled={busy} />
    <button class="primary-btn" disabled={busy}>Tìm kiếm</button>
    <select aria-label="Loại góp ý" value={category} disabled={busy} onchange={e => {
      filter(status,1,e.currentTarget.value,query); e.currentTarget.value = category;
    }}>
      <option value="">Tất cả loại góp ý</option>
      {#each Object.entries(topics) as [key,label]}<option value={key}>{label}</option>{/each}
    </select>
    {#if category || term || status}<button type="button" class="secondary-btn" disabled={busy} onclick={() => filter('',1,'','')}>Xóa lọc</button>{/if}
  </form>
  <nav aria-label="Trạng thái góp ý">
    {#each ['', ...keys] as key}
      <button disabled={busy} aria-pressed={status === key} onclick={() => filter(key)}>
        {key ? states[key as Status] : 'Tất cả'} <b>{key ? counts[key as Status] : all}</b>
      </button>
    {/each}
  </nav>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if rows.length}
    <div class="panels">
      <div class="list">
        {#each rows as item (item.id)}
          <button class="row" aria-pressed={active?.id === item.id} disabled={busy}
            onclick={() => { if (item.id !== active?.id && canLeave()) { notice = error = ''; select(item); } }}>
            <strong lang="ja">{item.character || '—'}</strong>
            <span class="summary"><span class="line"><b>{topics[item.category]}</b>
              <span class="status-pill {item.status}">{states[item.status]}</span></span>
              <span class="excerpt">{item.message}</span>
              <small>{dates.format(new Date(item.created_at))}</small>
            </span>
          </button>
        {/each}
        {#if total > size}
          <footer>
            <button class="secondary-btn" disabled={busy || page === 1} onclick={() => filter(status,page-1)}>Trước</button>
            {page} / {Math.ceil(total/size)}
            <button class="secondary-btn" disabled={busy || page*size >= total} onclick={() => filter(status,page+1)}>Sau</button>
          </footer>
        {/if}
      </div>
      {#if active}
        {@const item = active}
        <article>
          <div class="identity">
            <strong lang="ja">{item.character || '—'}</strong>
            <div><h3>{topics[item.category]}</h3><small>{dates.format(new Date(item.created_at))}</small></div>
            {#if item.character && /^\p{Script=Han}$/u.test(item.character)}
              <a href={'/kanji/'+encodeURIComponent(item.character)} target="_blank" rel="noopener">Xem Kanji ↗</a>
            {/if}
          </div>
          <p class="message">{item.message}</p>
          {#if item.page_path}<small>Gửi từ {item.page_path}</small>{/if}
          <label for="state">Trạng thái</label>
          <select id="state" bind:value={next} disabled={busy}>
            {#each keys as k}<option value={k}>{states[k]}</option>{/each}
          </select>
          <label for="note">Ghi chú nội bộ</label>
          <textarea id="note" rows="4" maxlength="1000" bind:value={note} disabled={busy} placeholder="Ghi lại kết quả đối chiếu hoặc việc cần làm…"></textarea>
          <footer>
            <button class="secondary-btn" onclick={() => copy(item)}>Sao chép JSON</button>
            <button class="primary-btn" disabled={!dirty || busy} onclick={save}>Lưu thay đổi</button>
          </footer>
        </article>
      {/if}
    </div>
  {:else if !error}
    <p class="empty">{busy ? 'Đang tải góp ý…' : term || category || status ? 'Không có góp ý phù hợp.' : 'Chưa có góp ý nào.'}</p>
  {/if}
  <span role="status">{busy ? 'Đang cập nhật…' : notice}</span>
</section>

<style>
  .inbox { background:#fff; padding:clamp(14px,2vw,28px); border-radius:22px; box-shadow:var(--shadow); font-size:14px; }
  header, footer, .line, .identity, nav, .tools { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  h2,h3,p { margin:0; }
  h2 { font-size:23px; letter-spacing:-.035em; }
  .tools { margin:20px 0 14px; }
  input,select,textarea { font:inherit; padding:10px 12px; border:1px solid #d7e1e5; border-radius:10px; background:#f8fafb; color:var(--ink); }
  input { flex:1 1 180px; min-width:0; }
  .tools button { min-height:40px; }
  button { cursor:pointer; }
  button:disabled { cursor:default; opacity:.6; }
  nav { justify-content:flex-start; gap:5px; padding-bottom:16px; }
  nav button { font-weight:650; padding:8px 12px; color:var(--muted); border-radius:10px; background:transparent; border:0; }
  nav button:hover,.row:hover { background:#f3f8f9; }
  nav button[aria-pressed=true] { background:var(--ink); color:white; }
  nav b { margin-left:4px; font:600 12px var(--mono); }
  .panels { display:grid; grid-template-columns:minmax(0,42fr) minmax(0,58fr); border:1px solid var(--rule); border-radius:14px; overflow:hidden; }
  .list { min-width:0; max-height:620px; overflow:auto; background:#fafcfc; border-right:1px solid var(--rule); }
  .row { display:flex; width:100%; text-align:left; gap:14px; padding:16px; background:none; border:0; border-bottom:1px solid var(--rule); color:inherit; font:inherit; }
  .row[aria-pressed=true] { background:#eaf7f5; box-shadow:inset 4px 0 #13857b; }
  strong { flex:none; width:44px; height:44px; display:grid; place-items:center; font:700 24px var(--jp); border-radius:12px; background:white; border:1px solid var(--rule); }
  .summary { min-width:0; flex:1; }
  .line { gap:4px; }
  .excerpt { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#405662; margin:6px 0; }
  small { font-size:12px; color:var(--muted); overflow-wrap:anywhere; }
  article { min-width:0; padding:clamp(16px,2vw,28px); }
  .identity { justify-content:flex-start; }
  .identity strong { background:var(--ink); color:white; width:52px; height:52px; font-size:28px; }
  a { margin-left:auto; color:var(--teal); font-weight:700; }
  .message { font-size:16px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; margin:20px 0 10px; }
  label { display:block; font-weight:700; margin:20px 0 7px; }
  article select,textarea { width:100%; }
  textarea { resize:vertical; line-height:1.55; }
  footer { margin-top:14px; }
  .list footer { padding:0 14px 14px; }
  .empty { text-align:center; color:var(--muted); padding:64px 0; }
  [role=alert] { color:#a43126; margin-bottom:10px; }
  [role=status]:not(:empty) { display:block; margin-top:12px; color:var(--teal); }
  @media(max-width:760px) {
    .panels { grid-template-columns:minmax(0,1fr); }
    .list { max-height:245px; border:0; border-bottom:1px solid var(--rule); }
    .row { padding:12px; gap:8px; }
    .tools select { flex:1; }
    nav button { padding:7px; }
    h2 { font-size:18px; }
  }
</style>
