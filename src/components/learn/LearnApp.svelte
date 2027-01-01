<script lang="ts">
  import { onMount } from 'svelte';
  import type {
    ComponentMeta,
    IndexPayload,
    KanjiIndexItem,
    LexSearchTuple,
  } from '@/lib/types';
  import type { PhoneticFamily, SimilarPayload } from '@/lib/learn/types';
  import {
    loadComponentMeta,
    loadIndex,
    loadLexSearch,
  } from '@/lib/dataClient';
  import {
    loadPhoneticFamilies,
    loadSimilarData,
  } from '@/lib/learn/data';
  import { learnProgress } from '@/lib/learn/progress.svelte';
  import HorizonBackground from '../HorizonBackground.svelte';
  import QuizView from './QuizView.svelte';
  import NetworkView from './NetworkView.svelte';
  import ReaderView from './ReaderView.svelte';

  type LearnTab = 'on-tap' | 'mang-luoi' | 'doc';

  const TABS: { id: LearnTab; label: string }[] = [
    { id: 'on-tap', label: 'Ôn tập' },
    { id: 'mang-luoi', label: 'Mạng lưới' },
    { id: 'doc', label: 'Đọc thích ứng' },
  ];

  let activeTab = $state<LearnTab>('on-tap');

  let indexData = $state.raw<IndexPayload | null>(null);
  let byChar = $state.raw<Map<string, KanjiIndexItem>>(new Map());
  let compMeta = $state.raw<ComponentMeta | null>(null);
  let loadError = $state('');

  // Lazy bundles
  let families = $state.raw<PhoneticFamily[]>([]);
  let familiesLoaded = $state(false);
  let familiesLoading = $state(false);

  let similar = $state.raw<SimilarPayload | null>(null);
  let similarLoading = $state(false);

  let lexData = $state.raw<LexSearchTuple[] | null>(null);
  let lexLoading = $state(false);

  // Deep-link params for NetworkView
  let deepFamilyId = $state<string | null>(null);
  let deepChar = $state<string | null>(null);
  let deepVsChar = $state<string | null>(null);
  let urlSynced = false;

  // Backup popover state
  let backupOpen = $state(false);
  let importText = $state('');
  let importStatus = $state<{ kind: '' | 'ok' | 'err'; text: string }>({ kind: '', text: '' });
  let copyState = $state<'idle' | 'copied'>('idle');
  let copyTimer = 0;

  const allKanji = $derived(indexData?.kanji ?? []);
  const dueCount = $derived(learnProgress.dueCount);
  const knownCount = $derived(learnProgress.knownSet.size);
  const trackedCount = $derived(learnProgress.trackedCount);

  function parseTab(raw: string | null): LearnTab | null {
    if (raw === 'on-tap' || raw === 'mang-luoi' || raw === 'doc') return raw;
    return null;
  }

  function replaceUrl(tab: LearnTab, netParams?: { family?: string | null; k?: string | null; vs?: string | null }) {
    if (typeof window === 'undefined' || !urlSynced) return;
    const sp = new URLSearchParams();
    sp.set('tab', tab);
    if (tab === 'mang-luoi') {
      const fam = netParams && 'family' in netParams ? netParams.family : deepFamilyId;
      const k = netParams && 'k' in netParams ? netParams.k : deepChar;
      const vs = netParams && 'vs' in netParams ? netParams.vs : deepVsChar;
      if (fam) sp.set('family', fam);
      if (k) sp.set('k', k);
      if (vs) sp.set('vs', vs);
    }
    const nextSearch = `?${sp.toString()}`;
    if (nextSearch !== window.location.search) {
      window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}${window.location.hash}`);
    }
  }

  async function ensureFamiliesLoaded() {
    if (familiesLoaded || familiesLoading) return;
    familiesLoading = true;
    try {
      families = await loadPhoneticFamilies();
      familiesLoaded = true;
    } catch {
      // Fail gracefully; UI handles empty families cleanly.
    } finally {
      familiesLoading = false;
    }
  }

  async function ensureSimilarLoaded() {
    if (similar || similarLoading) return;
    similarLoading = true;
    try {
      similar = await loadSimilarData();
    } catch {
      // Fail gracefully.
    } finally {
      similarLoading = false;
    }
  }

  async function ensureLexLoaded() {
    if (lexData || lexLoading) return;
    lexLoading = true;
    try {
      lexData = await loadLexSearch();
    } catch {
      // Fail gracefully.
    } finally {
      lexLoading = false;
    }
  }

  function openTab(tab: LearnTab, params?: Record<string, string>) {
    activeTab = tab;
    if (tab === 'mang-luoi') {
      if (params) {
        if ('family' in params) deepFamilyId = params.family || null;
        if ('k' in params) deepChar = params.k || null;
        if ('vs' in params) deepVsChar = params.vs || null;
        if (params.k && !('family' in params)) deepFamilyId = null;
        if (params.k && !('vs' in params)) deepVsChar = null;
      }
      void ensureFamiliesLoaded();
      void ensureSimilarLoaded();
    } else if (tab === 'doc') {
      void ensureLexLoaded();
    } else if (tab === 'on-tap') {
      void ensureFamiliesLoaded();
    }
    replaceUrl(tab);
  }

  function syncNetworkParams(next: { family?: string; k?: string; vs?: string }) {
    deepFamilyId = next.family ?? null;
    deepChar = next.k ?? null;
    deepVsChar = next.vs ?? null;
    if (activeTab === 'mang-luoi') {
      replaceUrl('mang-luoi', next);
    }
  }

  function handleTabKeydown(e: KeyboardEvent) {
    const idx = TABS.findIndex((t) => t.id === activeTab);
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    else return;
    e.preventDefault();
    openTab(TABS[next].id);
    const parent = (e.currentTarget as HTMLElement).parentElement;
    parent?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  function downloadBackup() {
    const json = learnProgress.exportJSON();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const date = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nikaglow-kanji-${date}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    importStatus = { kind: 'ok', text: `Đã tải bản sao lưu (${trackedCount} chữ).` };
  }

  async function copyBackup() {
    const json = learnProgress.exportJSON();
    try {
      await navigator.clipboard.writeText(json);
      copyState = 'copied';
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        copyState = 'idle';
      }, 1800);
      importStatus = { kind: 'ok', text: `Đã chép JSON (${trackedCount} chữ) vào bộ nhớ tạm.` };
    } catch {
      importStatus = { kind: 'err', text: 'Trình duyệt không cho phép sao chép tự động.' };
    }
  }

  function runImport() {
    const raw = importText.trim();
    if (!raw) {
      importStatus = { kind: 'err', text: 'Hãy dán chuỗi JSON sao lưu trước khi khôi phục.' };
      return;
    }
    const allowed = byChar.size > 0 ? new Set(byChar.keys()) : undefined;
    const res = learnProgress.importJSON(raw, allowed);
    if (!res.ok) {
      importStatus = { kind: 'err', text: res.error || 'Dữ liệu JSON không hợp lệ.' };
      return;
    }
    importText = '';
    importStatus = {
      kind: 'ok',
      text: res.imported > 0
        ? `Đã khôi phục ${res.imported} chữ${res.skipped ? ` (bỏ qua ${res.skipped} mục cũ/không khớp)` : ''}.`
        : `Không có mục mới hơn để nhập${res.skipped ? ` (đã bỏ qua ${res.skipped} mục)` : ''}.`,
    };
  }

  function handleFileImport(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      importText = typeof reader.result === 'string' ? reader.result : '';
      runImport();
      input.value = '';
    };
    reader.onerror = () => {
      importStatus = { kind: 'err', text: 'Không đọc được tệp JSON đã chọn.' };
      input.value = '';
    };
    reader.readAsText(file);
  }

  onMount(() => {
    learnProgress.init();

    const sp = new URLSearchParams(window.location.search);
    const paramTab = parseTab(sp.get('tab'));
    const fam = sp.get('family')?.trim() || null;
    const k = sp.get('k')?.trim() || null;
    const vs = sp.get('vs')?.trim() || null;
    deepFamilyId = fam;
    deepChar = k;
    deepVsChar = vs;

    if (paramTab) {
      activeTab = paramTab;
    } else if (fam || k || vs) {
      activeTab = 'mang-luoi';
    } else {
      activeTab = 'on-tap';
    }
    urlSynced = true;
    replaceUrl(activeTab);

    const signalPageReady = () => {
      (window as Window & { __keSignalPageReady?: () => void }).__keSignalPageReady?.();
    };

    void ensureFamiliesLoaded();
    void ensureSimilarLoaded();
    void ensureLexLoaded();

    Promise.all([
      loadIndex(),
      loadComponentMeta().catch(() => null),
    ])
      .then(([payload, meta]) => {
        const map = new Map<string, KanjiIndexItem>();
        for (const d of payload.kanji) map.set(d.k, d);
        byChar = map;
        if (meta) compMeta = meta;
        indexData = payload;
        signalPageReady();
      })
      .catch((err) => {
        loadError = err?.message || 'Không tải được dữ liệu Kanji.';
        signalPageReady();
      });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && backupOpen) {
        backupOpen = false;
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(copyTimer);
      window.removeEventListener('keydown', onKey);
      learnProgress.destroy();
    };
  });
</script>

<HorizonBackground level={0} motion={false} />

<header class="app-header learn-header">
  <div class="brand">
    <a class="brand-mark" href="/" aria-label="Trang chủ NikaGlow">
      <img src="/favicon.svg" alt="" width="38" height="38" />
    </a>
    <div class="brand-stack">
      <a class="brand-name" href="/">Nika<span class="glow">Glow</span></a>
      <span class="brand-tool">Học Kanji</span>
    </div>
  </div>

  <div class="header-center">
    <div
      class="learn-tabs"
      role="tablist"
      aria-label="Chế độ học"
      data-active={activeTab}
    >
      {#each TABS as tab}
        <button
          type="button"
          role="tab"
          class="learn-tab"
          id={`learn-tab-${tab.id}`}
          aria-selected={activeTab === tab.id}
          aria-controls={`learn-panel-${tab.id}`}
          tabindex={activeTab === tab.id ? 0 : -1}
          data-text={tab.label}
          onpointerenter={tab.id === 'doc' ? () => void ensureLexLoaded() : tab.id === 'mang-luoi' ? () => void ensureSimilarLoaded() : undefined}
          onpointerdown={tab.id === 'doc' ? () => void ensureLexLoaded() : tab.id === 'mang-luoi' ? () => void ensureSimilarLoaded() : undefined}
          onclick={() => openTab(tab.id)}
          onkeydown={handleTabKeydown}
        >
          <span class="learn-tab-inner">
            <span>{tab.label}</span>
            {#if tab.id === 'on-tap'}
              <span class="learn-due-slot tabular-num" data-empty={dueCount === 0 ? '' : undefined} aria-label={dueCount > 0 ? `${dueCount} chữ đến hạn` : undefined}>
                {dueCount > 0 ? dueCount : ''}
              </span>
            {/if}
          </span>
        </button>
      {/each}
    </div>
  </div>

  <div class="header-actions">
    <a href="/" class="hdr-btn learn-nav-link">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="10.5" cy="10.5" r="7" />
        <path d="m16 16 5 5" />
      </svg>
      <span>Tra cứu</span>
    </a>

    <div class="backup-anchor">
      <button
        type="button"
        class="hdr-btn"
        aria-expanded={backupOpen}
        aria-haspopup="dialog"
        aria-controls="learn-backup-popover"
        onclick={() => {
          backupOpen = !backupOpen;
          if (backupOpen) importStatus = { kind: '', text: '' };
        }}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3v12m0 0-4-4m4 4 4-4" />
          <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
        <span>Sao lưu</span>
      </button>

      {#if backupOpen}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="backup-backdrop" onclick={() => (backupOpen = false)}></div>
      {/if}

      <div
        id="learn-backup-popover"
        class="backup-popover"
        data-open={backupOpen ? 'true' : 'false'}
        role="dialog"
        aria-label="Sao lưu và khôi phục tiến độ học"
        aria-hidden={!backupOpen}
        inert={!backupOpen}
      >
        <div class="backup-head">
          <div>
            <h2>Sao lưu tiến độ</h2>
            <p class="backup-stats tabular-num">
              <strong>{trackedCount}</strong> đang theo dõi · <strong>{knownCount}</strong> đã thuộc · <strong>{dueCount}</strong> đến hạn
            </p>
          </div>
          <button type="button" class="backup-close" aria-label="Đóng bảng sao lưu" onclick={() => (backupOpen = false)}>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="m18 6-12 12M6 6l12 12" />
            </svg>
          </button>
        </div>

        {#if learnProgress.storageError}
          <p class="backup-warn" role="alert">{learnProgress.storageError}</p>
        {/if}

        <div class="backup-block">
          <span class="backup-label">Xuất dữ liệu JSON</span>
          <div class="backup-row">
            <button type="button" class="primary-btn" onclick={downloadBackup}>
              Tải tệp JSON
            </button>
            <button type="button" class="secondary-btn widest-btn" onclick={copyBackup}>
              <span class="widest-label" data-hidden={copyState !== 'idle' ? '' : undefined} aria-hidden={copyState !== 'idle' ? 'true' : undefined}>Sao chép</span>
              <span class="widest-label" data-hidden={copyState !== 'copied' ? '' : undefined} aria-hidden={copyState !== 'copied' ? 'true' : undefined}>Đã chép</span>
            </button>
          </div>
        </div>

        <div class="backup-block">
          <div class="backup-label-row">
            <label class="backup-label" for="learn-import-json">Khôi phục từ JSON</label>
            <label class="backup-file-btn">
              Chọn tệp…
              <input type="file" accept="application/json,.json" onchange={handleFileImport} />
            </label>
          </div>
          <textarea
            id="learn-import-json"
            class="backup-textarea"
            rows="3"
            bind:value={importText}
            placeholder={'{"version":1,"cards":{...}}'}
            spellcheck="false"
          ></textarea>
          <div class="backup-foot">
            <button type="button" class="secondary-btn" onclick={runImport}>Khôi phục JSON</button>
          </div>
          <p class="backup-status" data-kind={importStatus.kind} role="status" aria-live="polite">
            {importStatus.text}
          </p>
        </div>
      </div>
    </div>
  </div>
</header>

<main class="learn-main">
  <div class="learn-shell">
    {#if loadError}
      <section class="learn-card learn-empty" role="alert">
        <p>{loadError}</p>
        <button type="button" class="primary-btn" onclick={() => window.location.reload()}>Tải lại trang</button>
      </section>
    {:else if !indexData}
      <section class="learn-skeleton" aria-busy="true" aria-label="Đang tải dữ liệu học Kanji">
        <div class="learn-card learn-skel-box"></div>
        <div class="learn-card learn-skel-box tall"></div>
      </section>
    {:else if activeTab === 'on-tap'}
      <div id="learn-panel-on-tap" role="tabpanel" aria-labelledby="learn-tab-on-tap">
        <QuizView {allKanji} {byChar} {compMeta} {families} onOpenTab={openTab} />
      </div>
    {:else if activeTab === 'mang-luoi'}
      <div id="learn-panel-mang-luoi" role="tabpanel" aria-labelledby="learn-tab-mang-luoi">
        <NetworkView
          {allKanji}
          {byChar}
          {compMeta}
          {families}
          {familiesLoading}
          {similar}
          {similarLoading}
          initialFamilyId={deepFamilyId}
          initialChar={deepChar}
          initialVsChar={deepVsChar}
          onParamsChange={syncNetworkParams}
        />
      </div>
    {:else}
      <div id="learn-panel-doc" role="tabpanel" aria-labelledby="learn-tab-doc">
        <ReaderView
          {byChar}
          lex={lexData}
          {lexLoading}
          onOpenNetwork={(char) => openTab('mang-luoi', { k: char })}
        />
      </div>
    {/if}
  </div>
</main>
