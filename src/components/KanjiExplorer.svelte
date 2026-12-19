<script lang="ts">
  import { onMount } from 'svelte';
  import type {
    ComponentMeta,
    IndexPayload,
    KanjiDetail,
    KanjiIndexItem,
    LexSearchTuple,
    ScaleId,
  } from '@/lib/types';
  import {
    loadComponentMeta,
    loadIndex,
    loadKanjiDetail,
    loadLexSearch,
    trackEvent,
  } from '@/lib/dataClient';
  import {
    GRADE_CHOICES,
    JLPT_COLORS,
    SCALE_CHOICES,
    WK_BANDS,
    gradeLabel,
    readingLabel,
    readingList,
  } from '@/lib/format';
  import {
    buildKanjiMeaningsMap,
    buildWordIndex,
    cleanText,
    matchFilters,
    matchVocabLevel,
    normVi,
    scoreField,
    sortByScale,
    type SearchField,
    type SearchWordIndex,
  } from '@/lib/search';
  import KanjiDrawer from './KanjiDrawer.svelte';
  import FeedbackModal from './FeedbackModal.svelte';

  const PAGE_SIZE = 42;
  const THEME_KEY = 'ke_web_theme';
  const MOTION_KEY = 'ke_web_horizon_motion';
  const JLPT_BG_KEY = 'ke_web_horizon_jlpt';

  let indexData = $state<IndexPayload | null>(null);
  let loadError = $state('');
  let compMeta = $state<ComponentMeta | null>(null);
  let lexData = $state<LexSearchTuple[] | null>(null);
  let wordIndex = $state<SearchWordIndex[] | null>(null);
  let lexLoading = $state(false);
  let kanjiMeanings = $state<Map<string, SearchField[]>>(new Map());
  let byChar = $state<Map<string, KanjiIndexItem>>(new Map());

  // Navigation & filter state
  let mode = $state<'kanji' | 'meaning'>('kanji');
  let query = $state('');
  let scale = $state<ScaleId>('jlpt');
  let lvl = $state(0);
  let wkFilter = $state(0);
  let gradeFilter = $state(0);
  let page = $state(0);
  let selectedChar = $state<string | null>(null);
  let selectedDetail = $state<KanjiDetail | null>(null);
  let keepPartId = $state<string | null>(null);
  let chosenWordIdx = $state<number | null>(null);
  let trail = $state<{ char: string; scale: ScaleId; lvl: number; wkFilter: number; gradeFilter: number; page: number }[]>([]);

  // Popover & settings state
  let activeMenu = $state<'filter' | 'settings' | null>(null);
  let menuLeft = $state(16);
  let showBars = $state(true);
  let showHanViet = $state(true);
  let bgTheme = $state<'washi' | 'horizon'>('washi');
  let horizonMotion = $state(true);
  let horizonJlpt = $state(true);

  // Scrubber preview tooltip
  let previewSeg = $state<{ page: number; label: string; leftPct: number } | null>(null);

  // Feedback modal
  let feedbackOpen = $state(false);
  let feedbackTarget = $state<KanjiIndexItem | null>(null);

  // Refs
  let searchInputEl: HTMLInputElement | undefined = $state();
  let filterBtnEl: HTMLButtonElement | undefined = $state();
  let settingsBtnEl: HTMLButtonElement | undefined = $state();
  let domeEl: HTMLDivElement | undefined = $state();
  let glowEl: HTMLDivElement | undefined = $state();
  let missTrackTimer = 0;

  // Derived filtered results
  const allKanji = $derived(indexData?.kanji ?? []);

  const searchResult = $derived.by(() => {
    const key = query.trim().toLowerCase().normalize('NFC');
    const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);

    if (!key) {
      return {
        chars: [...allKanji].filter(permit).sort((a, b) => sortByScale(a, b, scale)),
        words: [] as number[],
        notes: [] as string[],
      };
    }

    if (mode === 'kanji') {
      const letters = [...new Set([...key].filter((c) => /\p{Script=Han}/u.test(c)))];
      const known = letters.map((c) => byChar.get(c)).filter((x): x is KanjiIndexItem => Boolean(x));
      const chars = known.filter(permit);
      const missing = letters.filter((c) => !byChar.has(c));
      const notes: string[] = [];
      if (missing.length) notes.push(`Chưa có trong dữ liệu · ${missing.join(' ')}`);
      if (known.length > chars.length) notes.push(`${known.length - chars.length} chữ bị ẩn bởi bộ lọc`);
      if (!letters.length) notes.push('Nhập một hoặc nhiều chữ Kanji. Để tìm tiếng Việt, chọn Nghĩa.');
      return { chars, words: [] as number[], notes };
    }

    const term = cleanText(key);
    if (!term) return { chars: [] as KanjiIndexItem[], words: [] as number[], notes: [] as string[] };
    const plain = term === normVi(term);
    const ranks = new Map<string, number>();

    for (const d of allKanji) {
      if (!permit(d)) continue;
      const fields = kanjiMeanings.get(d.k) ?? [];
      let best = Infinity;
      for (const f of fields) {
        best = Math.min(best, scoreField(f, term, plain));
      }
      if (Number.isFinite(best)) ranks.set(d.k, best);
    }

    const chars = allKanji
      .filter((d) => ranks.has(d.k))
      .sort((a, b) => (ranks.get(a.k) ?? 99) - (ranks.get(b.k) ?? 99) || sortByScale(a, b, scale));

    const buckets: number[][] = Array.from({ length: 12 }, () => []);
    if (wordIndex && lexData) {
      for (let i = 0; i < wordIndex.length; i++) {
        const fields = wordIndex[i].fields;
        if (!fields.length) continue;
        let s = scoreField(fields[0], term, plain);
        if (!Number.isFinite(s)) {
          for (let j = 1; j < fields.length; j++) {
            s = Math.min(s, 6 + scoreField(fields[j], term, plain));
          }
        }
        if (Number.isFinite(s) && matchVocabLevel(lexData[i][4], scale, lvl)) {
          buckets[s].push(i);
        }
      }
    }
    const words = buckets.flat();
    return { chars, words, notes: [] as string[] };
  });

  const browsingMeaning = $derived(Boolean(query.trim() && mode === 'meaning'));
  const totalMatches = $derived(searchResult.chars.length);
  const totalPages = $derived(Math.max(1, Math.ceil(totalMatches / PAGE_SIZE)));
  const visibleChars = $derived(searchResult.chars.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));
  const selectedKanji = $derived(selectedChar ? byChar.get(selectedChar) ?? null : null);

  const filterActive = $derived(scale !== 'jlpt' || lvl !== 0 || wkFilter !== 0 || gradeFilter !== 0);

  const dominantLevel = $derived.by(() => {
    if (!horizonJlpt || bgTheme !== 'horizon') return 0;
    const counts = new Map<number, number>();
    for (const d of visibleChars) {
      counts.set(d.l, (counts.get(d.l) ?? 0) + 1);
    }
    let best = 0;
    let bestN = 0;
    for (const [lv, n] of counts) {
      if (n > bestN) {
        bestN = n;
        best = lv;
      }
    }
    return best;
  });

  const scrubberSegments = $derived.by(() => {
    const pages = Math.ceil(totalMatches / PAGE_SIZE);
    if (pages < 2) return [];
    const minWeight = Math.ceil(PAGE_SIZE * 0.45);
    return Array.from({ length: pages }, (_, n) => {
      const chunk = searchResult.chars.slice(n * PAGE_SIZE, (n + 1) * PAGE_SIZE);
      const counts = new Map<number, number>();
      for (const d of chunk) counts.set(d.l, (counts.get(d.l) ?? 0) + 1);
      let pos = 0;
      const stops: string[] = [];
      for (const [lv, cnt] of counts) {
        const end = pos + (100 * cnt) / chunk.length;
        stops.push(`${JLPT_COLORS[lv]} ${pos}% ${end}%`);
        pos = end;
      }
      const stripe = stops.length === 1 ? JLPT_COLORS[chunk[0].l] : `linear-gradient(90deg,${stops.join(',')})`;
      const lvLabel = [...counts.keys()].map((l) => `N${l}`).join(' / ');
      return {
        page: n,
        weight: Math.max(chunk.length, minWeight),
        stripe,
        label: `Trang ${n + 1} / ${pages} · ${lvLabel}`,
      };
    });
  });

  // Track empty searches (debounced)
  $effect(() => {
    const q = query.trim();
    const isMiss = browsingMeaning && !lexLoading && searchResult.chars.length === 0 && searchResult.words.length === 0;
    window.clearTimeout(missTrackTimer);
    if (isMiss && q.length >= 2) {
      missTrackTimer = window.setTimeout(() => {
        trackEvent({ event_type: 'search_miss', query: q });
      }, 900);
    }
  });

  // Sync body classes for theme and display switches
  $effect(() => {
    document.body.classList.toggle('plain', !showBars);
    document.body.classList.toggle('nohan', !showHanViet);
    document.body.classList.toggle('theme-horizon', bgTheme === 'horizon');
  });

  // Ambient Horizon Glow GPU transform loop
  $effect(() => {
    const active = bgTheme === 'horizon' && horizonMotion;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!active || reduce) {
      if (domeEl) domeEl.style.transform = '';
      if (glowEl) glowEl.style.transform = '';
      return;
    }
    let raf = 0;
    let last = 0;
    let elapsed = 0;
    const tick = (now: number) => {
      if (last) elapsed += Math.min(0.1, (now - last) / 1000);
      last = now;
      const w = Math.sin(elapsed * 0.8);
      if (domeEl) domeEl.style.transform = `scale(${1 + w * 0.021})`;
      if (glowEl) glowEl.style.transform = `scale(${1 + w * 0.105})`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });

  async function ensureLexLoaded() {
    if (lexData || lexLoading) return;
    lexLoading = true;
    try {
      const data = await loadLexSearch();
      lexData = data;
      wordIndex = buildWordIndex(data);
    } catch {
      // Fail gracefully without crashing UI
    } finally {
      lexLoading = false;
    }
  }

  async function openKanji(char: string, nextKeepPartId: string | null = null, nextWordIdx: number | null = null) {
    if (!byChar.has(char)) return;
    if (selectedChar && selectedChar !== char) {
      trail = [...trail, { char: selectedChar, scale, lvl, wkFilter, gradeFilter, page }];
    }
    selectedChar = char;
    keepPartId = nextKeepPartId;
    chosenWordIdx = nextWordIdx;
    selectedDetail = null;

    // Reveal selected character page if visible in current match list
    const idx = searchResult.chars.findIndex((d) => d.k === char);
    if (idx >= 0) page = Math.floor(idx / PAGE_SIZE);

    trackEvent({ event_type: 'kanji_open', kanji_char: char });

    const [detail, meta] = await Promise.all([
      loadKanjiDetail(char),
      compMeta ? Promise.resolve(compMeta) : loadComponentMeta(),
    ]);
    if (selectedChar === char) {
      selectedDetail = detail;
    }
    if (!compMeta && meta) compMeta = meta;
  }

  function closeDrawer() {
    selectedChar = null;
    selectedDetail = null;
    keepPartId = null;
    chosenWordIdx = null;
    trail = [];
  }

  function goBack() {
    const prev = trail.at(-1);
    if (!prev) return;
    trail = trail.slice(0, -1);
    scale = prev.scale;
    lvl = prev.lvl;
    wkFilter = prev.wkFilter;
    gradeFilter = prev.gradeFilter;
    page = prev.page;
    selectedChar = prev.char;
    keepPartId = null;
    chosenWordIdx = null;
    loadKanjiDetail(prev.char).then((d) => {
      if (selectedChar === prev.char) selectedDetail = d;
    }).catch(() => {});
  }

  function switchScale(next: ScaleId) {
    scale = next;
    lvl = 0;
    wkFilter = 0;
    gradeFilter = 0;
    page = 0;
  }

  function setQuick(val: number) {
    if (scale === 'wk') wkFilter = wkFilter === val ? 0 : val;
    else if (scale === 'grade') gradeFilter = gradeFilter === val ? 0 : val;
    else lvl = lvl === val ? 0 : val;
    page = 0;
  }

  function resetAll() {
    scale = 'jlpt';
    lvl = 0;
    wkFilter = 0;
    gradeFilter = 0;
    page = 0;
    query = '';
    activeMenu = null;
  }

  function toggleMenu(kind: 'filter' | 'settings') {
    if (activeMenu === kind) {
      activeMenu = null;
      return;
    }
    activeMenu = kind;
    const anchor = kind === 'filter' ? filterBtnEl : settingsBtnEl;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const width = kind === 'filter' ? 548 : 372;
      const target = kind === 'settings' ? rect.right - width : rect.left + rect.width / 2 - width / 2;
      menuLeft = Math.max(12, Math.min(target, window.innerWidth - Math.min(width, window.innerWidth - 24) - 12));
    }
  }

  function setMode(next: 'kanji' | 'meaning') {
    mode = next;
    page = 0;
    if (next === 'meaning') ensureLexLoaded();
    searchInputEl?.focus();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  function persistTheme(next: 'washi' | 'horizon') {
    bgTheme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch {}
  }

  function persistMotion(next: boolean) {
    horizonMotion = next;
    try { localStorage.setItem(MOTION_KEY, next ? '1' : '0'); } catch {}
  }

  function persistJlptBg(next: boolean) {
    horizonJlpt = next;
    try { localStorage.setItem(JLPT_BG_KEY, next ? '1' : '0'); } catch {}
  }

  onMount(() => {
    try {
      const t = localStorage.getItem(THEME_KEY);
      if (t === 'horizon' || t === 'washi') bgTheme = t;
      if (localStorage.getItem(MOTION_KEY) === '0') horizonMotion = false;
      if (localStorage.getItem(JLPT_BG_KEY) === '0') horizonJlpt = false;
    } catch {}

    loadIndex()
      .then((payload) => {
        indexData = payload;
        const map = new Map<string, KanjiIndexItem>();
        for (const d of payload.kanji) map.set(d.k, d);
        byChar = map;
        kanjiMeanings = buildKanjiMeaningsMap(payload.kanji);

        // Apply URL query parameters
        const sp = new URLSearchParams(window.location.search);
        const sParam = sp.get('scale');
        if (sParam === 'jlpt' || sParam === 'wk' || sParam === 'grade') scale = sParam;
        const lvParam = sp.get('level');
        if (lvParam && /^N[1-5]$/i.test(lvParam)) {
          scale = 'jlpt';
          lvl = Number(lvParam[1]);
        }
        const kParam = sp.get('kanji');
        if (kParam && map.has(kParam)) {
          openKanji(kParam);
        }

        trackEvent({ event_type: 'page_view' });
      })
      .catch((err) => {
        loadError = err?.message || 'Không tải được dữ liệu Kanji.';
      });

    const onKey = (e: KeyboardEvent) => {
      if (feedbackOpen) return;
      if (e.key === 'Escape') {
        if (activeMenu) { activeMenu = null; return; }
        if (selectedChar) { closeDrawer(); return; }
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputEl?.focus();
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
</script>

<!-- Optional ambient Horizon Glow layer -->
<div class="horizon-bg" data-jlpt={dominantLevel} aria-hidden="true">
  <div class="horizon-dome" bind:this={domeEl}></div>
  <div class="horizon-glow" bind:this={glowEl}></div>
  <div class="horizon-grain"></div>
</div>

<header class="app-header">
  <a class="brand" href="/">
    <b class="brand-mark">字</b>
    <span>Kanji Explorer</span>
    <span class="scope-pill" aria-live="polite">
      {totalMatches.toLocaleString('vi-VN')} chữ{#if browsingMeaning} · {searchResult.words.length} từ{/if}
    </span>
  </a>

  <div class="header-center">
    <div class="search-box">
      <div class="modes" role="group" aria-label="Kiểu tìm kiếm">
        <button type="button" aria-pressed={mode === 'kanji'} onclick={() => setMode('kanji')}>Kanji</button>
        <button type="button" aria-pressed={mode === 'meaning'} onclick={() => setMode('meaning')}>Nghĩa</button>
      </div>
      <input
        bind:this={searchInputEl}
        type="search"
        bind:value={query}
        oninput={() => { page = 0; }}
        autocomplete="off"
        spellcheck="false"
        placeholder={mode === 'kanji' ? 'Nhập Kanji, ví dụ 一 国 人…' : 'Nhập nghĩa, Hán Việt…'}
        aria-label={mode === 'kanji' ? 'Tìm Kanji' : 'Tìm theo nghĩa'}
      />
      <kbd>/</kbd>
    </div>

    <button
      bind:this={filterBtnEl}
      type="button"
      class="hdr-btn"
      class:active={filterActive}
      aria-expanded={activeMenu === 'filter'}
      onclick={() => toggleMenu('filter')}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M3 7h18M6 12h12m-9 5h6" />
      </svg>
      <span>Bộ lọc</span>
    </button>
  </div>

  <div class="header-actions">
    <button
      bind:this={settingsBtnEl}
      type="button"
      class="hdr-btn icon-only"
      aria-label="Cài đặt"
      title="Cài đặt"
      aria-expanded={activeMenu === 'settings'}
      onclick={() => toggleMenu('settings')}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M4 8h9m4 0h3M4 16h3m4 0h9" />
        <circle cx="15" cy="8" r="2" />
        <circle cx="9" cy="16" r="2" />
      </svg>
    </button>
    <button type="button" class="hdr-btn icon-only" aria-label="Toàn màn hình" title="Toàn màn hình (F)" onclick={toggleFullscreen}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 4H5a1 1 0 0 0-1 1v4m11-5h4a1 1 0 0 1 1 1v4M9 20H5a1 1 0 0 1-1-1v-4m11 5h4a1 1 0 0 0 1-1v-4" />
      </svg>
    </button>
  </div>
</header>

{#if activeMenu}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="menu-backdrop" onclick={() => (activeMenu = null)}></div>

  <section
    class="menu-popover"
    class:settings={activeMenu === 'settings'}
    style={`left:${menuLeft}px`}
    role="dialog"
    aria-label={activeMenu === 'filter' ? 'Bộ lọc' : 'Cài đặt'}
  >
    {#if activeMenu === 'filter'}
      <fieldset>
        <legend>Hệ phân cấp</legend>
        <div class="choices scales">
          {#each SCALE_CHOICES as [val, label]}
            <button type="button" class="choice-btn" class:selected={scale === val} onclick={() => switchScale(val)}>
              {label}
            </button>
          {/each}
        </div>
      </fieldset>

      {#if scale === 'jlpt'}
        <fieldset>
          <legend>Cấp JLPT</legend>
          <div class="choices levels">
            {#each [0, 5, 4, 3, 2, 1] as n}
              <button
                type="button"
                class="choice-btn"
                class:selected={lvl === n}
                onclick={() => { lvl = n; page = 0; }}
              >
                <span>{n ? `N${n}` : 'Tất cả'}</span>
                {#if n}
                  <i class="choice-bar" style={`background:${JLPT_COLORS[n]}`}></i>
                {/if}
              </button>
            {/each}
          </div>
        </fieldset>
      {:else if scale === 'wk'}
        <fieldset>
          <legend>Cấp WaniKani</legend>
          <div class="choices wk-bands">
            {#each WK_BANDS as [val, label]}
              <button
                type="button"
                class="choice-btn"
                class:selected={wkFilter === val}
                onclick={() => { wkFilter = val; page = 0; }}
              >
                {label}
              </button>
            {/each}
          </div>
        </fieldset>
      {:else}
        <fieldset>
          <legend>Lớp học Nhật Bản</legend>
          <div class="choices grades">
            {#each GRADE_CHOICES as [val, , fullLabel]}
              <button
                type="button"
                class="choice-btn"
                class:selected={gradeFilter === val}
                onclick={() => { gradeFilter = val; page = 0; }}
              >
                {fullLabel}
              </button>
            {/each}
          </div>
        </fieldset>
      {/if}

      <div class="menu-actions">
        <button type="button" class="quiet-btn" onclick={resetAll}>↺ Xóa bộ lọc</button>
        <span class="menu-count">{totalMatches.toLocaleString('vi-VN')} chữ</span>
      </div>
    {:else}
      <label class="setting-row">
        <span>Vạch màu JLPT và tần suất</span>
        <span class="toggle"><input type="checkbox" bind:checked={showBars} /><i></i></span>
      </label>
      <label class="setting-row">
        <span>Âm Hán Việt</span>
        <span class="toggle"><input type="checkbox" bind:checked={showHanViet} /><i></i></span>
      </label>

      <div class="menu-section-title">Giao diện nền</div>
      <div class="theme-choices" role="radiogroup" aria-label="Chọn giao diện nền">
        <button type="button" class="theme-btn" class:selected={bgTheme === 'washi'} onclick={() => persistTheme('washi')}>
          <i class="theme-swatch washi"></i>Washi
        </button>
        <button type="button" class="theme-btn" class:selected={bgTheme === 'horizon'} onclick={() => persistTheme('horizon')}>
          <i class="theme-swatch horizon"></i>Horizon Glow
        </button>
      </div>
      <label class="setting-row" class:disabled={bgTheme !== 'horizon'}>
        <span>Chuyển động nền</span>
        <span class="toggle">
          <input type="checkbox" checked={horizonMotion} disabled={bgTheme !== 'horizon'} onchange={(e) => persistMotion((e.target as HTMLInputElement).checked)} />
          <i></i>
        </span>
      </label>
      <label class="setting-row" class:disabled={bgTheme !== 'horizon'}>
        <span>Đổi màu theo JLPT</span>
        <span class="toggle">
          <input type="checkbox" checked={horizonJlpt} disabled={bgTheme !== 'horizon'} onchange={(e) => persistJlptBg((e.target as HTMLInputElement).checked)} />
          <i></i>
        </span>
      </label>

      <div class="menu-section-title">Phím tắt</div>
      <div class="keyrow"><span>Tìm kiếm</span><kbd>/</kbd></div>
      <div class="keyrow"><span>Toàn màn hình</span><kbd>F</kbd></div>
      <div class="keyrow"><span>Đóng ngăn thông tin</span><kbd>Esc</kbd></div>

      <details class="credits-details">
        <summary>Nguồn dữ liệu &amp; giấy phép</summary>
        <p>
          <strong>2.383 chữ · 10.425 từ vựng</strong> đã Việt hóa. Dữ liệu từ OpenJLPT, JMdict/KANJIDIC2 (EDRDG),
          Unihan 17.0, WaniKani API v2 (cấu tạo &amp; cấp 1–60 cho 2.047 chữ), đối chiếu KanaDojo và nét KanjiVG.
          Xem <a href="/credits">trang ghi công đầy đủ</a>.
        </p>
      </details>
    {/if}
  </section>
{/if}

<main class="app-main" class:has-drawer={Boolean(selectedKanji)} class:searching={browsingMeaning}>
  {#if loadError}
    <div class="empty-state">
      <p>{loadError}</p>
    </div>
  {:else if !indexData}
    <div class="empty-state">
      <p>Đang tải kho Kanji...</p>
    </div>
  {:else if browsingMeaning}
    <section id="dictionary" aria-label="Kết quả tìm kiếm">
      {#if lexLoading}
        <p style="color:var(--muted);padding:12px 0">Đang nạp từ điển tiếng Việt...</p>
      {/if}
      <div class="dict-columns">
        <section class="dict-col">
          <h3>Kanji <span>{searchResult.chars.length}</span></h3>
          <div class="dict-scroll">
            {#if !searchResult.chars.length}
              <p style="color:var(--muted);padding:10px 0">Không có Kanji phù hợp.</p>
            {:else}
              {#each searchResult.chars as d}
                <button
                  type="button"
                  class="match"
                  class:chosen={selectedChar === d.k}
                  style={`--level:${JLPT_COLORS[d.l]}`}
                  onclick={() => openKanji(d.k)}
                >
                  <b lang="ja">{d.k}</b>
                  <span>
                    <strong>{readingList(d)}</strong>
                    <small>{d.vi.join(' · ') || d.en[0] || ''}</small>
                  </span>
                  <em><i></i>N{d.l}</em>
                </button>
              {/each}
            {/if}
          </div>
        </section>

        <section class="dict-col">
          <h3>Từ vựng <span>{searchResult.words.length}</span></h3>
          <div class="dict-scroll">
            {#if !searchResult.words.length}
              <p style="color:var(--muted);padding:10px 0">Không có từ vựng phù hợp.</p>
            {:else if lexData && wordIndex}
              {#each searchResult.words.slice(0, 200) as idx}
                {@const row = lexData[idx]}
                {@const firstChar = [...row[0]].find((c) => byChar.has(c))}
                <button
                  type="button"
                  class="hit"
                  onclick={() => firstChar && openKanji(firstChar, null, idx)}
                >
                  <b lang="ja">{row[0]}</b>
                  <small lang="ja">{row[0] === row[1] ? '' : row[1]}</small>
                  <span>{row[3] ? '' : 'EN · '}{wordIndex[idx].gloss}</span>
                  <small>{row[5] || row[4] || '—'}</small>
                </button>
              {/each}
            {/if}
          </div>
        </section>
      </div>
    </section>
  {:else}
    <div class="deck">
      <div class="deck-head">
        {#if scale === 'wk'}
          <div class="quick-pills compact" role="group" aria-label="Lọc nhanh cấp WaniKani">
            {#each WK_BANDS as [n, label]}
              <button type="button" aria-pressed={wkFilter === n} onclick={() => setQuick(n)}>{label}</button>
            {/each}
          </div>
        {:else if scale === 'grade'}
          <div class="quick-pills compact" role="group" aria-label="Lọc nhanh lớp học Nhật Bản">
            {#each GRADE_CHOICES as [n, shortLabel]}
              <button type="button" aria-pressed={gradeFilter === n} onclick={() => setQuick(n)}>{shortLabel}</button>
            {/each}
          </div>
        {:else}
          <div class="quick-pills" role="group" aria-label="Lọc nhanh cấp độ JLPT">
            {#each [0, 5, 4, 3, 2, 1] as n}
              <button type="button" aria-pressed={lvl === n} onclick={() => setQuick(n)}>
                {#if n}<i style={`--dot:${JLPT_COLORS[n]}`}></i>{/if}
                {n ? `N${n}` : 'Tất cả'}
              </button>
            {/each}
          </div>
        {/if}

        <div class="page-info" aria-live="polite">
          {#if totalMatches}
            Trang {page + 1} / {totalPages} · {page * PAGE_SIZE + 1}–{Math.min(totalMatches, (page + 1) * PAGE_SIZE)} / {totalMatches.toLocaleString('vi-VN')} chữ
          {:else}
            0 chữ
          {/if}
        </div>
      </div>

      {#if !totalMatches}
        <div class="window empty-state">
          <p>{searchResult.notes.join(' · ') || 'Không có chữ phù hợp.'}</p>
          <button type="button" class="primary-btn" onclick={resetAll}>Xóa bộ lọc</button>
        </div>
      {:else}
        <div class="stage">
          {#if totalPages > 1}
            <button type="button" class="step prev" aria-label="Trang trước" disabled={page === 0} onclick={() => (page = Math.max(0, page - 1))}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-6 7 6 7" /></svg>
            </button>
          {/if}

          <div class="window">
            <div class="grid">
              {#each visibleChars as d (d.k)}
                <button
                  type="button"
                  class="tile"
                  class:on={selectedChar === d.k}
                  aria-pressed={selectedChar === d.k}
                  aria-label={[d.k, readingLabel(d), d.vi[0] || d.en[0], `N${d.l}`, d.w ? `WK ${d.w}` : '', gradeLabel(d.g)].filter(Boolean).join(' · ')}
                  title={[d.k, readingLabel(d), d.vi[0] || d.en[0], `N${d.l}`, d.w ? `WK ${d.w}` : '', gradeLabel(d.g)].filter(Boolean).join(' · ')}
                  style={`--c:${JLPT_COLORS[d.l]};--p:${d.r ? Math.max(0.25, 1 - d.r / 2550) : 0.35}`}
                  onclick={() => openKanji(d.k)}
                >
                  <b lang="ja">{d.k}</b>
                  <span>{readingLabel(d)}</span>
                </button>
              {/each}
            </div>
          </div>

          {#if totalPages > 1}
            <button type="button" class="step next" aria-label="Trang sau" disabled={page + 1 >= totalPages} onclick={() => (page = Math.min(totalPages - 1, page + 1))}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 6 7-6 7" /></svg>
            </button>
          {/if}
        </div>

        {#if scrubberSegments.length}
          <nav class="scrubber-nav" aria-label="Phân trang">
            <div class="track" style={`width:${Math.max(24, Math.min(72, scrubberSegments.length * 3.5 + 12))}%`} onpointerleave={() => (previewSeg = null)}>
              {#each scrubberSegments as seg}
                <i
                  class:current={seg.page === page}
                  class:past={seg.page < page}
                  style={`flex:${seg.weight};--stripe:${seg.stripe}`}
                  aria-label={seg.label}
                  role="button"
                  tabindex="0"
                  onclick={() => (page = seg.page)}
                  onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (page = seg.page)}
                  onpointerenter={(e) => {
                    const navRect = (e.currentTarget.closest('.scrubber-nav') as HTMLElement)?.getBoundingClientRect();
                    const r = e.currentTarget.getBoundingClientRect();
                    previewSeg = {
                      page: seg.page,
                      label: seg.label,
                      leftPct: navRect ? ((r.left + r.width / 2 - navRect.left) / navRect.width) * 100 : 50,
                    };
                  }}
                ></i>
              {/each}
            </div>
            {#if previewSeg}
              <div class="track-preview" style={`left:${previewSeg.leftPct}%`}>{previewSeg.label}</div>
            {/if}
          </nav>
        {/if}
      {/if}
    </div>
  {/if}

  {#if selectedKanji}
    <KanjiDrawer
      kanji={selectedKanji}
      detail={selectedDetail}
      {compMeta}
      {byChar}
      backChar={trail.at(-1)?.char ?? null}
      {keepPartId}
      {chosenWordIdx}
      onClose={closeDrawer}
      onBack={goBack}
      onPick={openKanji}
      onFeedback={(k) => {
        feedbackTarget = k;
        feedbackOpen = true;
      }}
    />
  {/if}
</main>

<FeedbackModal
  bind:open={feedbackOpen}
  kanjiId={feedbackTarget?.id ?? ''}
  character={feedbackTarget?.k ?? ''}
/>
