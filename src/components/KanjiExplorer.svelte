<script lang="ts">
  import { onMount, tick } from 'svelte';
  import gsap from 'gsap';
  import type {
    ComponentMeta,
    IndexPayload,
    KanjiDetail,
    KanjiIndexItem,
    LexSearchTuple,
    ScaleId,
  } from '@/lib/types';
  import {
    getCachedKanjiDetail,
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
  import HorizonBackground from './HorizonBackground.svelte';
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
  let menuTip = $state(180);
  let showBars = $state(true);
  let showHanViet = $state(true);
  let bgTheme = $state<'washi' | 'horizon'>('washi');
  let horizonMotion = $state(true);
  let horizonJlpt = $state(true);

  // Scrubber preview tooltip
  let previewSeg = $state<{ page: number; label: string; leftPx: number } | null>(null);

  // Coupled drawer animation state
  let drawerOpening = $state(false);
  let drawerClosing = $state(false);

  // Feedback modal
  let feedbackOpen = $state(false);
  let feedbackTarget = $state<KanjiIndexItem | null>(null);

  // Refs
  let searchInputEl: HTMLInputElement | undefined = $state();
  let filterBtnEl: HTMLButtonElement | undefined = $state();
  let settingsBtnEl: HTMLButtonElement | undefined = $state();
  let deckEl: HTMLDivElement | undefined = $state();
  let winEl: HTMLDivElement | undefined = $state();
  let gridEl: HTMLDivElement | undefined = $state();
  let seamEl: HTMLDivElement | undefined = $state();
  let navEl: HTMLElement | undefined = $state();
  let trackEl: HTMLDivElement | undefined = $state();
  let needleEl: HTMLSpanElement | undefined = $state();
  let pageNumSpanEl: HTMLSpanElement | undefined = $state();
  let mainEl: HTMLElement | undefined = $state();
  let missTrackTimer = 0;

  // GSAP animation handles (client-only)
  let introTl: gsap.core.Timeline | null = null;
  let coupledTl: gsap.core.Timeline | null = null;
  let pageTl: gsap.core.Timeline | null = null;
  let outgoingEl: HTMLElement | null = null;
  let openRaf = 0;
  let closeTimer = 0;
  let sheenRaf = 0;
  let pendingPoint: { x: number; y: number } | null = null;
  const OPEN_S = 0.3;
  const CLOSE_S = 0.24;

  function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }

  function finishIntroNow() {
    if (!introTl) return;
    introTl.progress(1).kill();
    introTl = null;
  }

  function runHeroIntro() {
    if (typeof window === 'undefined' || prefersReducedMotion() || browsingMeaning || !deckEl) return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('kanji')) return;
    finishIntroNow();
    const tiles = gridEl ? gridEl.querySelectorAll('.tile') : [];
    const headerItems = document.querySelectorAll('.app-header > *');
    const deckHeadItems = document.querySelectorAll('.deck-head > *');
    introTl = gsap.timeline({
      defaults: { clearProps: 'transform,opacity' },
      onComplete: () => { introTl = null; },
    });
    if (headerItems.length) {
      introTl.from(headerItems, { y: -8, opacity: 0, duration: 0.32, stagger: 0.04, ease: 'power3.out' }, 0);
    }
    if (deckHeadItems.length) {
      introTl.from(deckHeadItems, { y: 6, opacity: 0, duration: 0.28, stagger: 0.035, ease: 'power2.out' }, 0.04);
    }
    if (winEl) {
      introTl.from(winEl, { y: 10, opacity: 0, duration: 0.36, ease: 'power3.out' }, 0.06);
    }
    if (tiles.length) {
      introTl.from(
        tiles,
        {
          y: 8,
          opacity: 0,
          duration: 0.3,
          stagger: { amount: 0.18, grid: [3, 14], from: 'start' },
          ease: 'power3.out',
        },
        0.1,
      );
    }
    if (navEl) {
      introTl.from(navEl, { y: 6, opacity: 0, duration: 0.24, ease: 'power2.out' }, 0.18);
    }
  }

  function applySheen() {
    sheenRaf = 0;
    if (!pendingPoint || !winEl) return;
    const rect = winEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.max(0, Math.min(100, ((pendingPoint.x - rect.left) / rect.width) * 100));
    const yPct = Math.max(0, Math.min(100, ((pendingPoint.y - rect.top) / rect.height) * 100));
    winEl.style.setProperty('--mx', `${xPct.toFixed(1)}%`);
    winEl.style.setProperty('--my', `${yPct.toFixed(1)}%`);
    winEl.style.setProperty('--sheen', '1');
  }

  function resetSheen() {
    if (sheenRaf) {
      cancelAnimationFrame(sheenRaf);
      sheenRaf = 0;
    }
    pendingPoint = null;
    winEl?.style.setProperty('--sheen', '0');
  }

  function handleWindowPointerMove(e: PointerEvent) {
    if (prefersReducedMotion() || e.pointerType === 'touch') return;
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
    pendingPoint = { x: e.clientX, y: e.clientY };
    if (!sheenRaf) sheenRaf = requestAnimationFrame(applySheen);
  }

  function cancelCoupledMotion() {
    if (openRaf) {
      cancelAnimationFrame(openRaf);
      openRaf = 0;
    }
    window.clearTimeout(closeTimer);
    closeTimer = 0;
    if (coupledTl) {
      coupledTl.kill();
      coupledTl = null;
    }
    const drawerEl = mainEl?.querySelector('.drawer') as HTMLElement | null;
    const targets = [deckEl, drawerEl].filter((x): x is HTMLElement => Boolean(x));
    if (targets.length) gsap.set(targets, { clearProps: 'transform,opacity' });
    deckEl?.classList.remove('animating');
    drawerOpening = false;
    drawerClosing = false;
  }

  function cancelPageTurn() {
    if (pageTl) {
      pageTl.kill();
      pageTl = null;
    }
    if (outgoingEl) {
      outgoingEl.remove();
      outgoingEl = null;
    }
    winEl?.querySelectorAll('.outgoing').forEach((el) => el.remove());
    if (seamEl) seamEl.style.opacity = '0';
    trackEl?.classList.remove('gliding');
    if (needleEl) needleEl.style.opacity = '0';
    const targets: Element[] = [];
    if (gridEl) {
      targets.push(gridEl, ...Array.from(gridEl.querySelectorAll('.tile')));
    }
    if (pageNumSpanEl) targets.push(pageNumSpanEl);
    if (seamEl) targets.push(seamEl);
    if (needleEl) targets.push(needleEl);
    if (targets.length) gsap.set(targets, { clearProps: 'transform,opacity' });
  }

  function needleCenterX(): number {
    if (trackEl?.classList.contains('gliding') && needleEl) {
      const liveX = Number(gsap.getProperty(needleEl, 'x'));
      if (Number.isFinite(liveX) && liveX > 0) return liveX;
    }
    const cur = trackEl?.querySelector('i.current') as HTMLElement | null;
    return cur ? cur.offsetLeft + cur.offsetWidth / 2 : 0;
  }

  async function goToPage(targetPage: number) {
    finishIntroNow();
    const maxPage = Math.max(0, Math.ceil(totalMatches / PAGE_SIZE) - 1);
    const next = Math.max(0, Math.min(maxPage, targetPage));
    if (next === page || !totalMatches) return;

    const wasGliding = Boolean(trackEl?.classList.contains('gliding'));
    const oldNeedleX = needleCenterX();
    cancelPageTurn();
    const dir = Math.sign(next - page);

    if (prefersReducedMotion() || !winEl || !gridEl) {
      page = next;
      return;
    }

    const cs = getComputedStyle(gridEl);
    const clone = gridEl.cloneNode(true) as HTMLElement;
    clone.className = 'outgoing';
    clone.inert = true;
    clone.setAttribute('aria-hidden', 'true');
    clone.style.left = `${gridEl.offsetLeft}px`;
    clone.style.top = `${gridEl.offsetTop}px`;
    clone.style.width = `${gridEl.offsetWidth}px`;
    clone.style.height = `${gridEl.offsetHeight}px`;
    clone.style.gridTemplateColumns = cs.gridTemplateColumns;
    clone.style.gridTemplateRows = cs.gridTemplateRows;
    clone.style.rowGap = cs.rowGap;
    outgoingEl = clone;

    page = next;
    await tick();

    if (!gridEl || !winEl) {
      clone.remove();
      outgoingEl = null;
      return;
    }
    gridEl.after(clone);

    const winW = winEl.clientWidth || 1000;
    const gap = 28;
    const slideDist = winW + gap;
    const dur = 0.24;
    const ease = 'power4.out';

    const curSeg = trackEl?.querySelector('i.current') as HTMLElement | null;
    const newNeedleX = curSeg ? curSeg.offsetLeft + curSeg.offsetWidth / 2 : 0;

    pageTl = gsap.timeline({
      onComplete: () => {
        outgoingEl?.remove();
        outgoingEl = null;
        if (seamEl) seamEl.style.opacity = '0';
        trackEl?.classList.remove('gliding');
        if (needleEl) needleEl.style.opacity = '0';
        pageTl = null;
      },
    });

    pageTl.fromTo(
      clone,
      { x: 0, opacity: 1, force3D: true },
      { x: -dir * slideDist, opacity: 0.45, duration: dur, ease, force3D: true },
      0,
    );

    pageTl.fromTo(
      gridEl,
      { x: dir * slideDist, opacity: 1, force3D: true },
      { x: 0, opacity: 1, duration: dur, ease, force3D: true, clearProps: 'transform,opacity' },
      0,
    );

    if (seamEl) {
      const seamStart = dir > 0 ? winW + gap / 2 : -gap / 2;
      const seamEnd = dir > 0 ? -gap / 2 : winW + gap / 2;
      pageTl.fromTo(
        seamEl,
        { x: seamStart, opacity: 0, force3D: true },
        {
          x: seamEnd,
          keyframes: [
            { opacity: 0.95, duration: dur * 0.2 },
            { opacity: 0.95, duration: dur * 0.6 },
            { opacity: 0, duration: dur * 0.2 },
          ],
          duration: dur,
          ease,
          force3D: true,
          clearProps: 'transform,opacity',
        },
        0,
      );
    }

    if (trackEl && needleEl && oldNeedleX > 0 && newNeedleX > 0 && (wasGliding || Math.abs(newNeedleX - oldNeedleX) > 0.5)) {
      trackEl.classList.add('gliding');
      needleEl.style.opacity = '1';
      pageTl.fromTo(
        needleEl,
        { x: oldNeedleX, force3D: true },
        { x: newNeedleX, duration: dur, ease, force3D: true },
        0,
      );
    }

    if (pageNumSpanEl) {
      pageTl.fromTo(
        pageNumSpanEl,
        { y: dir * 11, opacity: 0.25 },
        { y: 0, opacity: 1, duration: 0.19, ease: 'power3.out', clearProps: 'transform,opacity' },
        0.02,
      );
    }
  }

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

  // Exact v43 compact-set layout derivation (<= 4: 1 row, <= 18: 2 rows, else 3 rows)
  const gridRows = $derived(totalMatches <= 4 ? 1 : totalMatches <= 18 ? 2 : 3);
  const gridColumns = $derived(Math.ceil(Math.min(PAGE_SIZE, totalMatches) / gridRows) || 1);
  const isCompactSet = $derived(totalMatches > 0 && totalMatches <= 18);
  const isPaged = $derived(totalMatches > PAGE_SIZE);
  const finalRowOffsetIdx = $derived(
    totalMatches > 0 && totalMatches <= PAGE_SIZE && totalMatches % gridColumns !== 0
      ? totalMatches - (totalMatches % gridColumns)
      : -1,
  );
  const finalRowStartCol = $derived(
    finalRowOffsetIdx >= 0 ? 1 + gridColumns - (totalMatches % gridColumns) : 0,
  );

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
      const start = n * PAGE_SIZE + 1;
      const end = Math.min(totalMatches, (n + 1) * PAGE_SIZE);
      return {
        page: n,
        weight: Math.max(chunk.length, minWeight),
        stripe,
        label: `Trang ${n + 1} · ${start}–${end}${lvLabel ? ' · ' + lvLabel : ''}`,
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

  // Keep the transition color current when returning to a cached grid.
  $effect(() => {
    if (!indexData) return;
    const level = selectedKanji?.l || (scale === 'jlpt' ? lvl : 0);
    document.documentElement.dataset.transitionLevel = String(level);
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

  let metaPending = $state(false);
  let detailPending = $state(false);
  let deferredDetail = $state(false);
  let detailRequest = 0;
  let warmTimer = 0;

  function cancelWarmup() {
    window.clearTimeout(warmTimer);
  }

  function warmMeta() {
    if (compMeta || metaPending) return;
    metaPending = true;
    loadComponentMeta()
      .then(meta => { compMeta = meta; })
      .catch(() => {})
      .finally(() => { metaPending = false; });
  }

  function warmDetail(event: PointerEvent, char: string) {
    cancelWarmup();
    if (event.pointerType === 'touch' || drawerOpening || drawerClosing) return;
    warmTimer = window.setTimeout(() => {
      if (drawerOpening || drawerClosing) return;
      warmMeta();
      void loadKanjiDetail(char).catch(() => {});
    }, 80);
  }

  function selectDetail(char: string) {
    cancelWarmup();
    const request = ++detailRequest;
    selectedDetail = getCachedKanjiDetail(char);
    deferredDetail = !selectedDetail;
    detailPending = !selectedDetail;
    warmMeta();
    if (!selectedDetail) {
      loadKanjiDetail(char).catch(() => null).then(detail => {
        if (request !== detailRequest || selectedChar !== char || drawerClosing) return;
        selectedDetail = detail;
        detailPending = false;
      });
    }
  }

  async function openKanji(
    char: string,
    nextKeepPartId: string | null = null,
    nextWordIdx: number | null = null,
  ) {
    if (!byChar.has(char)) return;
    finishIntroNow();
    cancelPageTurn();

    const prevChar = selectedChar;
    const wasOpen = Boolean(prevChar && !drawerClosing);
    const animateOpen = !wasOpen && !prefersReducedMotion() && Boolean(deckEl) && !browsingMeaning;
    const beforeRect = animateOpen ? deckEl!.getBoundingClientRect() : null;

    if (animateOpen) {
      cancelCoupledMotion();
      drawerOpening = true;
    } else if (drawerClosing || drawerOpening) {
      cancelCoupledMotion();
    }

    if (selectedChar && selectedChar !== char) {
      trail = [...trail, { char: selectedChar, scale, lvl, wkFilter, gradeFilter, page }];
    }
    selectedChar = char;
    keepPartId = nextKeepPartId;
    chosenWordIdx = nextWordIdx;
    selectDetail(char);

    // Reveal selected character page if visible in current match list
    const idx = searchResult.chars.findIndex((d) => d.k === char);
    if (idx >= 0) page = Math.floor(idx / PAGE_SIZE);

    trackEvent({ event_type: 'kanji_open', kanji_char: char });

    if (animateOpen && beforeRect && deckEl) {
      await tick();
      const drawerEl = mainEl?.querySelector('.drawer') as HTMLElement | null;
      if (drawerEl && deckEl) {
        const afterRect = deckEl.getBoundingClientRect();
        const trayH = drawerEl.getBoundingClientRect().height || 360;
        const dy = (beforeRect.top + beforeRect.height / 2) - (afterRect.top + afterRect.height / 2);
        const drawerStartY = Math.min(88, Math.max(44, trayH * 0.18));
        deckEl.classList.add('animating');
        if (Math.abs(dy) > 1) gsap.set(deckEl, { y: dy, force3D: true });
        gsap.set(drawerEl, { y: drawerStartY, opacity: 0.01, force3D: true });
        openRaf = requestAnimationFrame(() => {
          openRaf = 0;
          coupledTl = gsap.timeline({
            onComplete: () => {
              coupledTl = null;
              deckEl?.classList.remove('animating');
              drawerOpening = false;
              const targets = [deckEl, drawerEl].filter((x): x is HTMLElement => Boolean(x));
              if (targets.length) gsap.set(targets, { clearProps: 'transform,opacity' });
            },
          });
          if (Math.abs(dy) > 1 && deckEl) {
            coupledTl.to(
              deckEl,
              { y: 0, duration: OPEN_S, ease: 'power3.out', force3D: true, clearProps: 'transform' },
              0,
            );
          }
          coupledTl.to(
            drawerEl,
            { y: 0, opacity: 1, duration: OPEN_S, ease: 'power3.out', force3D: true, clearProps: 'transform,opacity' },
            0,
          );
        });
      } else {
        drawerOpening = false;
      }
    } else if (wasOpen && prevChar !== char && !prefersReducedMotion()) {
      await tick();
      const fadeTargets = mainEl?.querySelectorAll('.drawer .paper svg, .drawer .read, .drawer .words-grid');
      if (fadeTargets && fadeTargets.length) {
        gsap.killTweensOf(fadeTargets);
        gsap.fromTo(
          fadeTargets,
          { opacity: 0.45 },
          { opacity: 1, duration: 0.18, ease: 'power2.out', clearProps: 'opacity' },
        );
      }
    }
  }

  async function closeDrawer() {
    finishIntroNow();
    cancelPageTurn();
    if (!selectedChar) return;
    const drawerEl = mainEl?.querySelector('.drawer') as HTMLElement | null;
    if (prefersReducedMotion() || !deckEl || !drawerEl || browsingMeaning) {
      cancelCoupledMotion();
      selectedChar = null;
      selectedDetail = null;
      keepPartId = null;
      chosenWordIdx = null;
      trail = [];
      return;
    }
    cancelCoupledMotion();
    const beforeRect = deckEl.getBoundingClientRect();
    drawerClosing = true;
    await tick();
    const afterRect = deckEl.getBoundingClientRect();
    const dy = (beforeRect.top + beforeRect.height / 2) - (afterRect.top + afterRect.height / 2);

    const finishClose = () => {
      if (!drawerClosing) return;
      cancelCoupledMotion();
      selectedChar = null;
      selectedDetail = null;
      keepPartId = null;
      chosenWordIdx = null;
      trail = [];
    };

    deckEl.classList.add('animating');
    if (Math.abs(dy) > 1) gsap.set(deckEl, { y: dy, force3D: true });
    gsap.set(drawerEl, { y: 0, opacity: 1, force3D: true });
    openRaf = requestAnimationFrame(() => {
      openRaf = 0;
      coupledTl = gsap.timeline({ onComplete: finishClose });
      if (Math.abs(dy) > 1 && deckEl) {
        coupledTl.to(
          deckEl,
          { y: 0, duration: CLOSE_S, ease: 'power3.out', force3D: true, clearProps: 'transform' },
          0,
        );
      }
      coupledTl.to(
        drawerEl,
        { y: 52, opacity: 0, duration: 0.22, ease: 'power2.out', force3D: true },
        0,
      );
    });
    closeTimer = window.setTimeout(finishClose, CLOSE_S * 1000 + 140);
  }

  function applyFilterKeepingDrawer() {
    finishIntroNow();
    cancelPageTurn();
    if (selectedChar) {
      const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);
      const key = query.trim().toLowerCase().normalize('NFC');
      const list = !key
        ? [...allKanji].filter(permit).sort((a, b) => sortByScale(a, b, scale))
        : searchResult.chars;
      const idx = list.findIndex((d) => d.k === selectedChar);
      page = idx >= 0 ? Math.floor(idx / PAGE_SIZE) : 0;
    } else {
      page = 0;
    }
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
    selectDetail(prev.char);
  }

  function switchScale(next: ScaleId) {
    scale = next;
    lvl = 0;
    wkFilter = 0;
    gradeFilter = 0;
    applyFilterKeepingDrawer();
  }

  function setQuick(val: number) {
    if (scale === 'wk') wkFilter = wkFilter === val ? 0 : val;
    else if (scale === 'grade') gradeFilter = gradeFilter === val ? 0 : val;
    else lvl = lvl === val ? 0 : val;
    applyFilterKeepingDrawer();
  }

  function resetAll() {
    finishIntroNow();
    cancelPageTurn();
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
      const rawWidth = kind === 'filter' ? 548 : 355;
      const width = Math.min(rawWidth, window.innerWidth - 32);
      const target = kind === 'settings' ? rect.right - width : rect.left + rect.width / 2 - width / 2;
      menuLeft = Math.max(16, Math.min(target, window.innerWidth - width - 16));
      menuTip = Math.max(20, Math.min(width - 20, rect.left + rect.width / 2 - menuLeft));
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

    const sp = new URLSearchParams(window.location.search);
    const kParam = sp.get('kanji');
    const sParam = sp.get('scale');
    const lvParam = sp.get('level');

    const preloadPromise = kParam
      ? Promise.all([
          loadIndex(),
          loadKanjiDetail(kParam).catch(() => null),
          loadComponentMeta().catch(() => null),
        ])
      : Promise.all([loadIndex(), Promise.resolve(null), Promise.resolve(null)]);

    preloadPromise
      .then(async ([payload, preDetail, preMeta]) => {
        const map = new Map<string, KanjiIndexItem>();
        for (const d of payload.kanji) map.set(d.k, d);

        if (sParam === 'jlpt' || sParam === 'wk' || sParam === 'grade') scale = sParam;
        if (lvParam && /^N[1-5]$/i.test(lvParam)) {
          scale = 'jlpt';
          lvl = Number(lvParam[1]);
        }

        // Apply index + preloaded kanji detail together so deep links render in one smooth frame
        byChar = map;
        kanjiMeanings = buildKanjiMeaningsMap(payload.kanji);
        if (preMeta) compMeta = preMeta;
        if (kParam && map.has(kParam)) {
          const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);
          const sorted = [...payload.kanji].filter(permit).sort((a, b) => sortByScale(a, b, scale));
          const idx = sorted.findIndex((d) => d.k === kParam);
          if (idx >= 0) page = Math.floor(idx / PAGE_SIZE);
          selectedChar = kParam;
          selectedDetail = preDetail;
          indexData = payload;
          trackEvent({ event_type: 'kanji_open', kanji_char: kParam });
        } else {
          indexData = payload;
          await tick();
          runHeroIntro();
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
      } else if (!browsingMeaning && !activeMenu && (e.key === 'PageDown' || e.key === 'PageUp')) {
        e.preventDefault();
        goToPage(page + (e.key === 'PageDown' ? 1 : -1));
      }
    };
    const onBlur = () => resetSheen();
    const onVis = () => {
      if (document.hidden) resetSheen();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelWarmup();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      finishIntroNow();
      cancelPageTurn();
      cancelCoupledMotion();
      resetSheen();
    };
  });
</script>

<HorizonBackground level={dominantLevel} motion={bgTheme === 'horizon' && horizonMotion} />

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
        oninput={() => { finishIntroNow(); cancelPageTurn(); page = 0; }}
        autocomplete="off"
        spellcheck="false"
        placeholder={mode === 'kanji' ? 'Nhập Kanji, ví dụ 一 国 人…' : 'Nhập nghĩa, Hán Việt…'}
        aria-label={mode === 'kanji' ? 'Tìm Kanji' : 'Tìm theo nghĩa'}
      />
      <kbd>/</kbd>
    </div>

    <button
      id="filter"
      bind:this={filterBtnEl}
      type="button"
      class="hdr-btn filter-btn"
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
    style={`left:${menuLeft}px;--tip:${menuTip}px`}
    role="dialog"
    aria-label={activeMenu === 'filter' ? 'Bộ lọc' : 'Cài đặt'}
  >
    <div class="menu-sheet">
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
                onclick={() => { lvl = n; applyFilterKeepingDrawer(); }}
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
                onclick={() => { wkFilter = val; applyFilterKeepingDrawer(); }}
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
                onclick={() => { gradeFilter = val; applyFilterKeepingDrawer(); }}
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
        <summary>Nguồn dữ liệu &amp; danh mục</summary>
        <p>
          <strong>2.383 chữ · 10.425 từ vựng</strong> đã Việt hóa. Dữ liệu từ OpenJLPT, JMdict/KANJIDIC2 (EDRDG),
          Unihan 17.0, WaniKani API v2 (cấu tạo &amp; cấp 1–60 cho 2.047 chữ), đối chiếu KanaDojo và nét KanjiVG.
          Xem <a href="/credits">trang ghi công đầy đủ</a>.
        </p>
        <div class="credits-nav">
          <a href="/jlpt/n5">N5</a>
          <a href="/jlpt/n4">N4</a>
          <a href="/jlpt/n3">N3</a>
          <a href="/jlpt/n2">N2</a>
          <a href="/jlpt/n1">N1</a>
          <a href="/wanikani/1-10">WaniKani</a>
          <a href="/lop/1">Lớp 1–6</a>
          <a href="/bo-thu">214 Bộ thủ</a>
        </div>
      </details>
    {/if}
    </div>
  </section>
{/if}

<main
  bind:this={mainEl}
  class="app-main"
  class:has-drawer={Boolean(selectedKanji) && !drawerClosing}
  class:drawer-closing={drawerClosing}
  class:searching={browsingMeaning}
>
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
                  onpointerenter={(event) => warmDetail(event, d.k)}
                  onpointerleave={cancelWarmup}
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
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={deckEl}
      class="deck"
      class:compact-set={isCompactSet}
      style={`--columns:${gridColumns};--rows:${gridRows}`}
      onpointerdowncapture={finishIntroNow}
    >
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
            Trang <span class="pg-num"><span bind:this={pageNumSpanEl}>{page + 1}</span></span> / {totalPages} · {page * PAGE_SIZE + 1}–{Math.min(totalMatches, (page + 1) * PAGE_SIZE)} / {totalMatches.toLocaleString('vi-VN')} chữ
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
            <button type="button" class="step prev" aria-label="Trang trước" disabled={page === 0} onclick={() => goToPage(page - 1)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-6 7 6 7" /></svg>
            </button>
          {/if}

          <div
            bind:this={winEl}
            class="window"
            class:paged={isPaged}
            onpointermove={handleWindowPointerMove}
            onpointerleave={resetSheen}
          >
            <div bind:this={gridEl} class="grid">
              {#each visibleChars as d, i (d.k)}
                <button
                  type="button"
                  class="tile"
                  class:on={selectedChar === d.k}
                  aria-pressed={selectedChar === d.k}
                  aria-label={[d.k, readingLabel(d), d.vi[0] || d.en[0], `N${d.l}`, d.w ? `WK ${d.w}` : '', gradeLabel(d.g)].filter(Boolean).join(' · ')}
                  title={[d.k, readingLabel(d), d.vi[0] || d.en[0], `N${d.l}`, d.w ? `WK ${d.w}` : '', gradeLabel(d.g)].filter(Boolean).join(' · ')}
                  style={`--c:${JLPT_COLORS[d.l]};--p:${d.r ? Math.max(0.25, 1 - d.r / 2550) : 0.35}${i === finalRowOffsetIdx ? `;grid-column-start:${finalRowStartCol}` : ''}`}
                  onpointerenter={(event) => warmDetail(event, d.k)}
                  onpointerleave={cancelWarmup}
                  onclick={() => openKanji(d.k)}
                >
                  <b lang="ja">{d.k}</b>
                  <span>{readingLabel(d)}</span>
                </button>
              {/each}
            </div>
            <div bind:this={seamEl} class="carousel-seam" aria-hidden="true"></div>
          </div>

          {#if totalPages > 1}
            <button type="button" class="step next" aria-label="Trang sau" disabled={page + 1 >= totalPages} onclick={() => goToPage(page + 1)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 6 7-6 7" /></svg>
            </button>
          {/if}
        </div>

        {#if scrubberSegments.length}
          <nav bind:this={navEl} class="scrubber-nav" aria-label="Phân trang">
            <div
              bind:this={trackEl}
              class="track"
              class:few={scrubberSegments.length <= 15}
              role="slider"
              tabindex="0"
              aria-label="Trang Kanji"
              aria-valuemin={1}
              aria-valuemax={scrubberSegments.length}
              aria-valuenow={page + 1}
              style={`width:${Math.max(24, Math.min(72, scrubberSegments.length * 3.5 + 12))}%`}
              onpointerleave={() => (previewSeg = null)}
              onkeydown={(e) => {
                const map: Record<string, number> = {
                  ArrowRight: page + 1,
                  ArrowUp: page + 1,
                  ArrowLeft: page - 1,
                  ArrowDown: page - 1,
                  Home: 0,
                  End: scrubberSegments.length - 1,
                };
                if (e.key in map) {
                  e.preventDefault();
                  goToPage(map[e.key]);
                }
              }}
            >
              {#each scrubberSegments as seg}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <i
                  class:current={seg.page === page}
                  class:past={seg.page < page}
                  style={`flex:${seg.weight};--stripe:${seg.stripe}`}
                  aria-label={seg.label}
                  onclick={() => goToPage(seg.page)}
                  onpointermove={(e) => {
                    if (!navEl) return;
                    const navRect = navEl.getBoundingClientRect();
                    const segRect = e.currentTarget.getBoundingClientRect();
                    const rawLeft = segRect.left + segRect.width / 2 - navRect.left;
                    previewSeg = {
                      page: seg.page,
                      label: seg.label,
                      leftPx: Math.max(64, Math.min(navRect.width - 64, rawLeft)),
                    };
                  }}
                ></i>
              {/each}
              <span bind:this={needleEl} class="track-needle" aria-hidden="true"></span>
            </div>
            <div
              class="track-preview"
              class:show={Boolean(previewSeg)}
              style={`left:${previewSeg?.leftPx ?? 0}px`}
              aria-hidden="true"
            >
              {previewSeg?.label ?? ''}
            </div>
          </nav>
        {/if}
      {/if}
    </div>
  {/if}

  {#if selectedKanji}
    <KanjiDrawer
      kanji={selectedKanji}
      detail={deferredDetail && drawerOpening ? null : selectedDetail}
      loading={detailPending || (deferredDetail && drawerOpening)}
      deferred={deferredDetail}
      {compMeta}
      {metaPending}
      {byChar}
      backChar={trail.at(-1)?.char ?? null}
      {keepPartId}
      {chosenWordIdx}
      opening={drawerOpening}
      closing={drawerClosing}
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
