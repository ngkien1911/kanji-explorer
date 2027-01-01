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
    warmGridPage,
  } from '@/lib/dataClient';
  import {
    LEVEL_FILTERS,
    JLPT_COLORS,
    SCALE_CHOICES,
    gradeLabel,
    gradeSlug,
    kanjiHref,
    readingLabel,
    readingList,
    wkBandSlug,
  } from '@/lib/format';
  import {
    PAGE_SIZE,
    buildKanjiMeaningsMap,
    buildKanjiReadingsMap,
    buildWordIndex,
    cleanText,
    hasHan,
    hasKana,
    kataToHira,
    matchFilters,
    matchVocabLevel,
    normVi,
    parseGradeParam,
    parseWkParam,
    romajiToHiragana,
    scoreField,
    scoreReading,
    sortByScale,
    SearchPostings,
    wordGloss,
  } from '@/lib/search';
  import LevelSwitch from './LevelSwitch.svelte';
  import HorizonBackground from './HorizonBackground.svelte';
  import KanjiDrawer from './KanjiDrawer.svelte';
  import FeedbackModal from './FeedbackModal.svelte';
  import { learnProgress } from '@/lib/learn/progress.svelte';

  const MOTION_KEY = 'ke_web_horizon_motion';
  const JLPT_BG_KEY = 'ke_web_horizon_jlpt';

  let indexData = $state.raw<IndexPayload | null>(null);
  let loadError = $state('');
  let compMeta = $state.raw<ComponentMeta | null>(null);
  let lexData = $state.raw<LexSearchTuple[] | null>(null);
  let wordIndex = $state.raw<Awaited<ReturnType<typeof buildWordIndex>> | null>(null);
  let lexLoading = $state(false);
  let byChar = $state.raw<Map<string, KanjiIndexItem>>(new Map());

  // Navigation & filter state
  const MEANING_DEBOUNCE_MS = 30;
  let mode = $state<'kanji' | 'meaning'>('kanji');
  let query = $state('');
  let activeQuery = $state('');
  let searchDebounceTimer = 0;
  let isComposing = false;
  let scale = $state<ScaleId>('jlpt');
  let lvl = $state(0);
  let wkFilter = $state(0);
  let gradeFilter = $state(0);
  const levelFilter = $derived(LEVEL_FILTERS[scale]);
  const currentLevel = $derived(scale === 'wk' ? wkFilter : scale === 'grade' ? gradeFilter : lvl);
  let page = $state(0);
  let selectedChar = $state<string | null>(null);
  let selectedDetail = $state.raw<KanjiDetail | null>(null);
  let keepPartId = $state<string | null>(null);
  let chosenWordIdx = $state<number | null>(null);
  let trail = $state<{ char: string; scale: ScaleId; lvl: number; wkFilter: number; gradeFilter: number; page: number }[]>([]);

  // Popover & settings state
  let activeMenu = $state<'filter' | 'settings' | null>(null);
  let menuLeft = $state(16);
  let menuTip = $state(180);
  let showBars = $state(true);
  let showHanViet = $state(true);
  let horizonMotion = $state(true);
  let horizonJlpt = $state(true);

  // Scrubber preview tooltip
  let previewSeg = $state<{ page: number; label: string; leftPx: number } | null>(null);
  let previewVisible = $state(false);
  let previewRaf = 0;
  let pendingPreviewSeg: { page: number; label: string; el: HTMLElement } | null = null;

  // Coupled drawer & page-turn animation state
  let drawerOpening = $state(false);
  let deferDrawerContent = $state(false);
  let drawerClosing = $state(false);
  let pageTurning = $state(false);

  // Feedback modal
  let feedbackOpen = $state(false);
  let feedbackTarget = $state<KanjiIndexItem | null>(null);

  // Refs
  let searchInputEl: HTMLInputElement | undefined = $state();
  let filterBtnEl: HTMLButtonElement | undefined = $state();
  let settingsBtnEl: HTMLButtonElement | undefined = $state();
  let deckEl: HTMLDivElement | undefined = $state();
  let winEl: HTMLDivElement | undefined = $state();
  let preparedPages = $state.raw<number[]>([]);
  let outgoingPage = $state<number | null>(null);
  let turnId = 0;
  let seamEl: HTMLDivElement | undefined = $state();
  let navEl: HTMLElement | undefined = $state();
  let trackEl: HTMLDivElement | undefined = $state();
  let needleEl: HTMLSpanElement | undefined = $state();
  let pageNumSpanEl: HTMLSpanElement | undefined = $state();
  let mainEl: HTMLElement | undefined = $state();
  let lastSearch = "";

  // Unified compositor-first animation handles (client-only)
  const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const DRAWER_OPEN_MS = 280;
  const DRAWER_CLOSE_MS = 240;
  const PAGE_TURN_MS = 260;
  const introAnimations = new Set<Animation>();
  let coupledMotion: Animation[] = [];
  let pageAnimations: Animation[] = [];
  let sheenEl: HTMLDivElement | undefined = $state();
  let sheenMedia: MediaQueryList | undefined;
  let sheenRaf = 0;
  let pendingPoint: { x: number; y: number } | null = null;

  function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }

  function finishIntroNow() {
    // The resting state is already in CSS. Cancelling avoids seeking through
    // every pending tile tween and resolving computed styles on pointerdown.
    for (const animation of introAnimations) animation.cancel();
    introAnimations.clear();
  }

  function runHeroIntro() {
    if (!deckEl || prefersReducedMotion() || browsingMeaning || new URLSearchParams(location.search).get('kanji')) return;
    finishIntroNow();

    // Individual translate composes with the window's centering transform
    // and the tiles' hover transforms.
    function reveal(nodes: Element[], y: number, duration: number, delay: number,
      stagger: number | ((i: number) => number)) {
      const frames = [
        { translate: `0 ${y}px`, opacity: 0 },
        { translate: '0 0px', opacity: 1 },
      ];
      nodes.forEach((el, i) => {
        const offset = typeof stagger === 'number' ? i * stagger : stagger(i);
        const animation = el.animate(frames, { duration, easing: MOTION_EASE, delay: delay + offset, fill: 'backwards' });
        introAnimations.add(animation);
        animation.onfinish = () => introAnimations.delete(animation);
      });
    }

    reveal([...document.querySelectorAll('.app-header > *')], -8, 320, 0, 40);
    reveal([...deckEl.querySelectorAll('.deck-head > *')], 6, 280, 40, 35);
    if (winEl) reveal([winEl], 10, 340, 60, 0);
    const gridEl = winEl?.querySelector('.grid');
    if (gridEl) {
      const tiles = [...gridEl.querySelectorAll('.tile')];
      const stagger = gsap.utils.distribute({ amount: 180, grid: [3, 14], from: 'start' });
      reveal(tiles, 8, 280, 100, i => Number(stagger(i, tiles[i], tiles)));
    }
    if (navEl) reveal([navEl], 6, 240, 180, 0);
  }

  function applySheen() {
    sheenRaf = 0;
    if (!pendingPoint || !winEl || !sheenEl) return;
    const rect = winEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(rect.width, pendingPoint.x - rect.left));
    const y = Math.max(0, Math.min(rect.height, pendingPoint.y - rect.top));
    sheenEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    sheenEl.style.opacity = '1';
  }

  function resetSheen() {
    if (sheenRaf) {
      cancelAnimationFrame(sheenRaf);
      sheenRaf = 0;
    }
    pendingPoint = null;
    if (sheenEl) sheenEl.style.opacity = '0';
  }

  function handleWindowPointerMove(e: PointerEvent) {
    if (e.pointerType === 'touch' || sheenMedia?.matches) return;
    pendingPoint = { x: e.clientX, y: e.clientY };
    if (!sheenRaf) sheenRaf = requestAnimationFrame(applySheen);
  }

  function deckScaleY(beforeH: number, afterH: number): number {
    // The first frame must exactly match the previous bounds, even on short screens.
    return beforeH > 0 && afterH > 0 ? beforeH / afterH : 1;
  }

  function drawerPose(el: Element) {
    const style = getComputedStyle(el);
    return {
      y: style.transform === 'none' ? 0 : new DOMMatrixReadOnly(style.transform).m42,
      opacity: Number(style.opacity),
      dim: Number(getComputedStyle(el.parentElement?.querySelector('.sheet-backdrop') ?? el).opacity),
    };
  }

  function slideDrawer(deck: HTMLElement | null, drawer: HTMLElement, dy: number, sy: number,
    start: { y: number; opacity: number; dim?: number } | null, closing: boolean, finish: () => void) {
    const motion: Animation[] = [];
    if (!deck) {
      // Only the scrim fades. Use percentages so a full slide needs no layout read.
      const remaining = start?.dim ?? 0;
      const options: KeyframeAnimationOptions = {
        duration: closing ? Math.max(100, 260 * remaining) : 330,
        easing: !closing ? 'cubic-bezier(.18,.8,.25,1)'
          : remaining < 1 ? 'cubic-bezier(.2,.5,.5,1)' : 'cubic-bezier(.4,0,.6,1)',
        fill: 'both',
      };
      const from = start ? start.y + 'px' : '100%';
      motion.push(drawer.animate([
        { transform: 'translate3d(0,' + from + ',0)' },
        { transform: closing ? 'translate3d(0,100%,0)' : 'translate3d(0,0,0)' },
      ], options));
      const backdrop = mainEl?.querySelector('.sheet-backdrop');
      if (backdrop) {
        motion.push(backdrop.animate([{ opacity: start?.dim ?? 0 }, { opacity: closing ? 0 : 1 }], options));
      }
    } else if (start) {
      const duration = closing ? DRAWER_CLOSE_MS : DRAWER_OPEN_MS;
      deck.classList.add('animating');
      motion.push(drawer.animate([
        { transform: `translate3d(0,${start.y}px,0)`, opacity: start.opacity },
        { transform: `translate3d(0,${closing ? 52 : 0}px,0)`, opacity: closing ? 0 : 1 },
      ], { duration, easing: MOTION_EASE, fill: 'both' }));
      if (Math.abs(dy) > 1 || Math.abs(sy - 1) > 0.005) {
        motion.push(deck.animate([
          { transform: `translate3d(0,${dy}px,0) scaleY(${sy})` },
          { transform: 'translate3d(0,0,0) scaleY(1)' },
        ], { duration, easing: MOTION_EASE, fill: 'both' }));
      }
    }
    coupledMotion = motion;
    Promise.all(motion.map(a => a.finished)).then(() => {
      if (coupledMotion === motion) finish();
    }, () => { /* Interrupted by a new selection or direction change. */ });
  }

  function cancelCoupledMotion() {
    deferDrawerContent = false;
    for (const animation of coupledMotion) animation.cancel();
    coupledMotion = [];
    deckEl?.classList.remove('animating');
    drawerOpening = false;
    drawerClosing = false;
  }

  function cancelPageTurn() {
    turnId++;
    for (const animation of pageAnimations) animation.cancel();
    pageAnimations = [];
    pageTurning = false;
    outgoingPage = null;
    if (seamEl) {
      seamEl.style.opacity = '0';
      seamEl.style.transform = '';
    }
    trackEl?.classList.remove('gliding');
    if (needleEl) {
      needleEl.style.opacity = '0';
      needleEl.style.transform = '';
    }
    if (pageNumSpanEl) {
      pageNumSpanEl.style.transform = '';
      pageNumSpanEl.style.opacity = '';
    }
  }

  function liveTransformX(el: Element): number {
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') return 0;
    const x = new DOMMatrixReadOnly(t).m41;
    return Number.isFinite(x) ? x : 0;
  }

  function segmentCenterX(segIndex: number): number {
    if (!trackEl) return 0;
    const seg = trackEl.children[segIndex] as HTMLElement | undefined;
    if (!seg) return 0;
    const tr = trackEl.getBoundingClientRect();
    const sr = seg.getBoundingClientRect();
    return sr.left - tr.left - trackEl.clientLeft + sr.width / 2;
  }

  function flushPreviewSeg() {
    previewRaf = 0;
    const pending = pendingPreviewSeg;
    pendingPreviewSeg = null;
    if (!pending || !navEl || !pending.el.isConnected) return;
    const navRect = navEl.getBoundingClientRect();
    const segRect = pending.el.getBoundingClientRect();
    const rawLeft = segRect.left + segRect.width / 2 - navRect.left;
    previewSeg = {
      page: pending.page,
      label: pending.label,
      leftPx: Math.max(64, Math.min(navRect.width - 64, rawLeft)),
    };
    previewVisible = true;
  }

  function schedulePreviewSeg(segPage: number, label: string, el: HTMLElement) {
    pendingPreviewSeg = { page: segPage, label, el };
    if (!previewRaf) previewRaf = requestAnimationFrame(flushPreviewSeg);
  }

  function clearPreviewSeg() {
    if (previewRaf) {
      cancelAnimationFrame(previewRaf);
      previewRaf = 0;
    }
    pendingPreviewSeg = null;
    // Keep the last label and position while the tooltip fades out.
    previewVisible = false;
  }

  function mobileSwipe(node: HTMLElement) {
    let start: { x: number; y: number; id: number } | null = null;
    let blockClick = false;
    function begin(e: PointerEvent) {
      if (e.target instanceof Element && e.target.closest('[data-no-swipe]')) return;
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      // Touch browsers can delay :active until release. Start feedback on contact.
      const tile = e.target instanceof Element ? e.target.closest('.tile') : null;
      if (tile && !prefersReducedMotion()) {
        tile.animate([
          { transform: 'scale(1)' },
          { transform: 'scale(0.9)', offset: 0.35 },
          { transform: 'scale(1)' },
        ], { duration: 200, easing: 'ease-in-out' });
      }
      if (screenWidth > 900 || totalPages < 2) return;
      blockClick = false;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    }
    function end(e: PointerEvent) {
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) < 32 || Math.abs(dx) < 1.4 * Math.abs(dy)) return;
      blockClick = true;
      goToPage(page + (dx < 0 ? 1 : -1));
    }
    function guard(e: MouseEvent) {
      if (blockClick && e.detail) {
        e.preventDefault();
        e.stopImmediatePropagation();
        blockClick = false;
      }
    }
    node.addEventListener('pointerdown', begin);
    node.addEventListener('pointerup', end);
    node.addEventListener('click', guard, true);
    return { destroy() {
      node.removeEventListener('pointerdown', begin);
      node.removeEventListener('pointerup', end);
      node.removeEventListener('click', guard, true);
    }};
  }

  let zoomPage = $state<number | null>(null);
  const displayedPage = $derived(zoomPage ?? page);

  // Stretch the actual ticks around the held page, keeping both ends fixed.
  // Hit testing uses the unscaled centres captured at pointerdown.
  function lensTransform(index: number, focus: number | null, count: number) {
    if (focus === null) return '';
    const anchor = focus + 0.5;
    const project = (x: number) => {
      const d = x - anchor;
      const span = d < 0 ? anchor : count - anchor;
      return x + Math.sign(d) * Math.min(5, span * 0.65)
        * (1 - Math.exp(-Math.abs(d) / 2)) * (1 - Math.abs(d) / span);
    };
    const left = project(index);
    const right = project(index + 1);
    const lift = Math.exp(-Math.abs(index - focus) / 3);
    return `translate(${(left - index) * 100}%, ${-5 * lift}px) scale(${right - left}, ${1 + 2.25 * lift})`;
  }

  function scrub(node: HTMLElement) {
    let id: number | null = null;
    let centers: number[] = [];
    let timer = 0;
    let candidate = 0;
    let origin = 0;
    function move(e: PointerEvent) {
      if (id !== e.pointerId) return;
      candidate = centers.reduce((best, x, i) =>
        Math.abs(e.clientX - x) < Math.abs(e.clientX - centers[best]) ? i : best, 0);
      if (zoomPage !== null || Math.abs(e.clientX - origin) > 4) zoomPage = candidate;
    }
    function begin(e: PointerEvent) {
      if (e.target instanceof Element && e.target.closest('[data-no-swipe]')) return;
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      id = e.pointerId;
      origin = e.clientX;
      node.setPointerCapture(id);
      centers = Array.from(node.querySelectorAll('i'), part => {
        const r = part.getBoundingClientRect();
        return r.left + r.width / 2;
      });
      move(e);
      timer = window.setTimeout(() => zoomPage = candidate, 200);
    }
    function reset() {
      clearTimeout(timer);
      zoomPage = null;
      id = null;
    }
    function finish(e: PointerEvent) {
      if (id !== e.pointerId) return;
      move(e);
      reset();
      const target = candidate;
      void tick().then(() => goToPage(target));
    }
    node.addEventListener('pointerdown', begin);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', finish);
    node.addEventListener('lostpointercapture', reset);
    return { destroy() {
      reset();
      node.removeEventListener('pointerdown', begin);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', finish);
      node.removeEventListener('lostpointercapture', reset);
    }};
  }

  async function goToPage(targetPage: number) {
    finishIntroNow();
    const maxPage = Math.max(0, Math.ceil(totalMatches / PAGE_SIZE) - 1);
    const next = Math.max(0, Math.min(maxPage, targetPage));
    if (next === page || !totalMatches) return;

    const dir = Math.sign(next - page);
    const current = winEl?.querySelector<HTMLElement>('.grid');
    if (prefersReducedMotion() || !winEl || !current) {
      cancelPageTurn();
      page = next;
      return;
    }

    // Read all geometry before mutating state or cancelling active animations.
    const wasGliding = Boolean(trackEl?.classList.contains('gliding'));
    const liveGridX = pageAnimations.length ? liveTransformX(current) : 0;
    const returning = next === outgoingPage ? winEl.querySelector<HTMLElement>('.outgoing') : null;
    const returnX = returning ? liveTransformX(returning) : null;
    const returnOpacity = returning ? Number(getComputedStyle(returning).opacity) : 1;
    const seamX = returning && seamEl ? liveTransformX(seamEl) : null;
    const seamOpacity = returning && seamEl ? Number(getComputedStyle(seamEl).opacity) : 0;
    const oldNeedleX = wasGliding && needleEl ? liveTransformX(needleEl) : segmentCenterX(page);
    const newNeedleX = segmentCenterX(next);
    const winW = winEl.clientWidth || 1000;
    cancelPageTurn();
    const id = turnId;

    const shouldGlideNeedle = Boolean(
      trackEl && needleEl && oldNeedleX > 0 && newNeedleX > 0 && (wasGliding || Math.abs(newNeedleX - oldNeedleX) > 0.5),
    );
    // Pin the floating needle before changing `page` so `i.current::after` never flashes on the new segment.
    if (shouldGlideNeedle && trackEl && needleEl) {
      trackEl.classList.add('gliding');
      needleEl.style.opacity = '1';
      needleEl.style.transform = `translate3d(${oldNeedleX}px,0,0)`;
    }

    pageTurning = true;
    outgoingPage = page;
    page = next;
    await tick();

    if (id !== turnId) return;
    const incoming = winEl?.querySelector<HTMLElement>('.grid');
    if (!incoming || !current.isConnected) {
      cancelPageTurn();
      return;
    }

    const gap = 28;
    const slideDist = winW + gap;
    const startX = returnX ?? dir * slideDist;
    const anims: Animation[] = [
      current.animate([
        { transform: `translate3d(${liveGridX}px,0,0)`, opacity: 1 },
        { transform: `translate3d(${-dir * slideDist}px,0,0)`, opacity: 0.45 },
      ], { duration: PAGE_TURN_MS, easing: MOTION_EASE, fill: 'both' }),
      incoming.animate([
        { transform: `translate3d(${startX}px,0,0)`, opacity: returnOpacity },
        { transform: 'translate3d(0,0,0)', opacity: 1 },
      ], { duration: PAGE_TURN_MS, easing: MOTION_EASE, fill: 'both' }),
    ];

    if (seamEl) {
      const seamStart = seamX ?? (dir > 0 ? winW + gap / 2 : -gap / 2);
      const seamEnd = dir > 0 ? -gap / 2 : winW + gap / 2;
      anims.push(
        seamEl.animate([
          { transform: `translate3d(${seamStart}px,0,0)` },
          { transform: `translate3d(${seamEnd}px,0,0)` },
        ], { duration: PAGE_TURN_MS, easing: MOTION_EASE, fill: 'both' }),
        seamEl.animate([
          { opacity: seamOpacity, offset: 0 },
          { opacity: 0.95, offset: 0.2 },
          { opacity: 0.95, offset: 0.8 },
          { opacity: 0, offset: 1 },
        ], { duration: PAGE_TURN_MS, easing: 'linear', fill: 'both' }),
      );
    }

    if (shouldGlideNeedle && needleEl) {
      anims.push(needleEl.animate([
        { transform: `translate3d(${oldNeedleX}px,0,0)` },
        { transform: `translate3d(${newNeedleX}px,0,0)` },
      ], { duration: PAGE_TURN_MS, easing: MOTION_EASE, fill: 'both' }));
    }

    if (pageNumSpanEl) {
      anims.push(pageNumSpanEl.animate([
        { transform: `translate3d(0,${dir * 10}px,0)`, opacity: 0.25 },
        { transform: 'translate3d(0,0,0)', opacity: 1 },
      ], { duration: 200, delay: 20, easing: MOTION_EASE, fill: 'backwards' }));
    }

    pageAnimations = anims;
    Promise.all(anims.map(a => a.finished)).then(() => {
      if (pageAnimations === anims) cancelPageTurn();
    }, () => { /* Interrupted by another page turn or drawer action. */ });
  }

  // Derived filtered results
  const allKanji = $derived(indexData?.kanji ?? []);

  // Build the Vietnamese search index and reading index from allKanji.
  const kanjiMeanings = $derived(buildKanjiMeaningsMap(allKanji));
  const kanjiReadings = $derived(buildKanjiReadingsMap(allKanji));

  const readingIndex = $derived.by(() => {
    const index = new SearchPostings();
    allKanji.forEach((d, i) => {
      for (const reading of kanjiReadings.get(d.k) ?? []) index.indexReading(reading, i);
    });
    return index;
  });
  const meaningIndex = $derived.by(() => {
    const index = new SearchPostings();
    allKanji.forEach((d, i) => index.indexFields(kanjiMeanings.get(d.k) ?? [], i));
    return index;
  });

  const searchResult = $derived.by(() => {
    const key = activeQuery.trim().toLowerCase().normalize('NFC');
    const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);

    if (!key) {
      if (scale === 'jlpt') {
        return {
          chars: lvl ? allKanji.filter(permit) : allKanji,
          words: [] as number[],
          notes: [] as string[],
        };
      }
      return {
        chars: allKanji.filter(permit).sort((a, b) => sortByScale(a, b, scale)),
        words: [] as number[],
        notes: [] as string[],
      };
    }

    if (mode === 'kanji') {
      if (hasHan(key)) {
        const letters = [...new Set([...key].filter((c) => /\p{Script=Han}/u.test(c)))];
        const known = letters.map((c) => byChar.get(c)).filter((x): x is KanjiIndexItem => Boolean(x));
        const chars = known.filter(permit);
        const missing = letters.filter((c) => !byChar.has(c));
        const notes: string[] = [];
        if (missing.length) notes.push(`Chưa có trong dữ liệu · ${missing.join(' ')}`);
        if (known.length > chars.length) notes.push(`${known.length - chars.length} chữ bị ẩn bởi bộ lọc`);
        return { chars, words: [] as number[], notes };
      }
      if (hasKana(key)) {
        const kanaTerm = kataToHira(key.replace(/[\s・.-]+/g, ''));
        const ranks = new Map<string, number>();
        const matches: KanjiIndexItem[] = [];
        for (const i of readingIndex.candidates('', kanaTerm)) {
          const d = allKanji[i];
          if (!permit(d)) continue;
          const s = scoreReading(kanjiReadings.get(d.k) ?? [], kanaTerm, false);
          if (Number.isFinite(s)) { ranks.set(d.k, s); matches.push(d); }
        }
        const chars = matches
          .sort((a, b) => (ranks.get(a.k) ?? 99) - (ranks.get(b.k) ?? 99) || sortByScale(a, b, scale));
        const notes = chars.length ? [] : [`Không tìm thấy Kanji có âm đọc “${key}”`];
        return { chars, words: [] as number[], notes };
      }
      return {
        chars: [] as KanjiIndexItem[],
        words: [] as number[],
        notes: ['Nhập chữ Kanji hoặc Kana (hiragana/katakana). Để tìm nghĩa, Hán Việt hoặc romaji, chọn Nghĩa.'],
      };
    }

    const term = cleanText(key);
    const isKanaInput = hasKana(key);
    const kanaTerm = isKanaInput ? kataToHira(key.replace(/[\s・.-]+/g, '')) : romajiToHiragana(key);
    const isRomaji = !isKanaInput;
    if (!term && !kanaTerm) return { chars: [] as KanjiIndexItem[], words: [] as number[], notes: [] as string[] };
    const plain = term === normVi(term);
    const ranks = new Map<string, number>();

    const matches: KanjiIndexItem[] = [];
    const candidates = SearchPostings.merge(
      term ? meaningIndex.candidates(term, null) : [],
      kanaTerm ? readingIndex.candidates('', kanaTerm) : [],
    );
    for (const i of candidates) {
      const d = allKanji[i];
      if (!permit(d)) continue;
      let best = Infinity;
      if (term) {
        const fields = kanjiMeanings.get(d.k) ?? [];
        for (const f of fields) {
          best = Math.min(best, scoreField(f, term, plain));
        }
      }
      if (kanaTerm) {
        best = Math.min(best, scoreReading(kanjiReadings.get(d.k) ?? [], kanaTerm, isRomaji));
      }
      if (Number.isFinite(best)) { ranks.set(d.k, best); matches.push(d); }
    }

    const chars = matches
      .sort((a, b) => (ranks.get(a.k) ?? 99) - (ranks.get(b.k) ?? 99) || sortByScale(a, b, scale));

    const buckets: number[][] = Array.from({ length: 12 }, () => []);
    if (wordIndex && lexData) {
      for (const i of wordIndex.postings.candidates(term, kanaTerm)) {
        const entry = wordIndex.entries[i];
        const fields = entry.fields;
        let s = Infinity;
        if (term && fields.length) {
          s = scoreField(fields[0], term, plain);
          if (!Number.isFinite(s)) {
            for (let j = 1; j < fields.length; j++) {
              s = Math.min(s, 6 + scoreField(fields[j], term, plain));
            }
          }
        }
        if (kanaTerm && entry.readingHira) {
          const rs =
            entry.readingHira === kanaTerm
              ? (isRomaji ? 1 : 0)
              : (!isRomaji || kanaTerm.length >= 2) && entry.readingHira.startsWith(kanaTerm)
                ? (isRomaji ? 3 : 2)
                : Infinity;
          s = Math.min(s, rs);
        }
        if (Number.isFinite(s) && matchVocabLevel(lexData[i][4], scale, lvl)) {
          buckets[Math.max(0, Math.min(11, Math.trunc(s)))].push(i);
        }
      }
    }
    const words = buckets.flat();
    return { chars, words, notes: [] as string[] };
  });

  const browsingMeaning = $derived(Boolean(activeQuery.trim() && mode === 'meaning'));
  const meaningPending = $derived(mode === 'meaning' && query.trim() !== activeQuery.trim());
  const totalMatches = $derived(searchResult.chars.length);
  const totalPages = $derived(Math.max(1, Math.ceil(totalMatches / PAGE_SIZE)));
  const visibleChars = $derived(searchResult.chars.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));
  // Keep page identity stable across turns. The outgoing grid stays mounted
  // until its animation finishes, including jumps via the scrubber.
  const gridPages = $derived.by(() => {
    const pages = new Set([page]);
    if (outgoingPage !== null) pages.add(outgoingPage);
    // Keep the third grid on a return to the first or last page, so
    // alternating between the same two pages never rebuilds their neighbor.
    if (preparedPages.includes(page)) {
      for (const n of preparedPages) {
        if (n < totalPages && pages.size < 3) pages.add(n);
      }
    }
    return [...pages].sort((a, b) => a - b);
  });

  $effect(() => {
    const n = page;
    const count = totalPages;
    if (pageTurning || browsingMeaning || selectedChar || count < 2 || prefersReducedMotion()) return;
    const prepare = () => {
      const neighbors = [n - 1, n, n + 1].filter(i => i >= 0 && i < count);
      if (!neighbors.every(i => preparedPages.includes(i))) preparedPages = neighbors;
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prepare);
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(prepare, PAGE_TURN_MS);
    return () => window.clearTimeout(timer);
  });

  const selectedKanji = $derived(selectedChar ? byChar.get(selectedChar) ?? null : null);

  // Keep the full card footprint. Only the tracks inside it adapt to the result count.
  const gridRows = $derived(totalMatches <= 8 ? 1 : totalMatches <= 18 ? 2 : 3);
  const gridColumns = $derived(Math.ceil(Math.min(PAGE_SIZE, totalMatches) / gridRows) || 1);
  const mobileColumns = $derived(Math.min(6, Math.max(1, Math.ceil(Math.sqrt(totalMatches * 6 / 7)))));
  const mobileRows = $derived(Math.ceil(totalMatches / mobileColumns) || 1);
  const isPaged = $derived(totalMatches > PAGE_SIZE);

  const filterActive = $derived(scale !== 'jlpt' || lvl !== 0 || wkFilter !== 0 || gradeFilter !== 0);

  const dominantLevel = $derived.by(() => {
    if (!horizonJlpt) return 0;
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

  const activeBgLevel = $derived(!horizonJlpt ? 0 : (selectedKanji ? selectedKanji.l : dominantLevel));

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

  // Count one settled query even if filters or search results change later.
  $effect(() => {
    const q = activeQuery.trim();
    if (!q) { lastSearch = ''; return; }
    if (!indexData || (mode === 'meaning' && (lexLoading || !lexData))) return;
    const key = mode + ':' + q;
    if (key === lastSearch) return;
    const miss = !searchResult.chars.length && !searchResult.words.length;
    const timer = window.setTimeout(() => {
      lastSearch = key;
      trackEvent({ event_type: 'search' });
      if (miss) trackEvent({ event_type: 'search_miss', query: q });
    }, 900);
    return () => window.clearTimeout(timer);
  });

  // Sync body classes for display switches
  $effect(() => {
    document.body.classList.toggle('plain', !showBars);
    document.body.classList.toggle('nohan', !showHanViet);
  });

  // Keep the transition & loader glow color synced with the active word or page.
  $effect(() => {
    if (!indexData) return;
    document.documentElement.dataset.transitionLevel = String(activeBgLevel);
  });

  // Synchronize filter, search, pagination, and open Kanji state to URL query parameters.
  $effect(() => {
    if (!indexData || drawerOpening || drawerClosing || pageTurning) return;
    const params = new URLSearchParams();
    if (scale !== 'jlpt') params.set('scale', scale);
    if (scale === 'jlpt' && lvl > 0) params.set('level', `N${lvl}`);
    if (scale === 'wk' && wkFilter > 0) params.set('wk', wkBandSlug(wkFilter));
    if (scale === 'grade' && gradeFilter > 0) params.set('grade', gradeSlug(gradeFilter));
    const trimmedQuery = activeQuery.trim();
    if (trimmedQuery) {
      params.set('q', trimmedQuery);
      if (mode === 'meaning') params.set('mode', 'meaning');
    }
    if (selectedChar) params.set('kanji', selectedChar);
    if (!browsingMeaning && !selectedChar && page > 0) params.set('page', String(page + 1));

    const nextSearch = params.toString() ? `?${params.toString()}` : '';
    if (nextSearch !== window.location.search) {
      window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}${window.location.hash}`);
    }
  });

  async function ensureLexLoaded() {
    if (lexData || lexLoading) return;
    lexLoading = true;
    try {
      const data = await loadLexSearch();
      wordIndex = await buildWordIndex(data);
      lexData = data;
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

  // Wait for paging to settle so scrubbing rapidly does not download every page.
  $effect(() => {
    if (!indexData || query.trim() || activeQuery.trim() || scale !== 'jlpt' || lvl || selectedChar) return;
    const current = page;
    const chars = visibleChars.map((d) => d.k);
    if (current === 0) {
      void warmGridPage(0, chars);
      return;
    }
    const timer = window.setTimeout(() => void warmGridPage(current, chars), 260);
    return () => window.clearTimeout(timer);
  });

  function prefetchDetail(char: string) {
    cancelWarmup();
    warmMeta();
    void loadKanjiDetail(char).catch(() => {});
  }

  function warmDetail(event: PointerEvent, char: string) {
    cancelWarmup();
    if (event.pointerType === 'touch' || drawerOpening || drawerClosing) return;
    warmTimer = window.setTimeout(() => {
      if (drawerOpening || drawerClosing) return;
      prefetchDetail(char);
    }, 45);
  }

  function selectDetail(char: string) {
    cancelWarmup();
    const request = ++detailRequest;
    selectedDetail = getCachedKanjiDetail(char);
    deferredDetail = deferDrawerContent || !selectedDetail;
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

    const prevChar = selectedChar;
    const wasOpen = Boolean(prevChar && !drawerClosing);
    const mobile = screenWidth <= 900;
    const animateOpen = !wasOpen && !prefersReducedMotion() && (mobile || (Boolean(deckEl) && !browsingMeaning));
    const closingEl = drawerClosing ? mainEl?.querySelector('.drawer') : null;
    const resume = closingEl ? drawerPose(closingEl) : null;
    const beforeRect = animateOpen && !mobile ? deckEl!.getBoundingClientRect() : null;
    finishIntroNow();
    cancelPageTurn();

    if (animateOpen) {
      cancelCoupledMotion();
      drawerOpening = true;
      // Fetch immediately, but keep both layouts stable until the slide finishes.
      deferDrawerContent = true;
    } else if (drawerClosing) {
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
    const idx = visibleChars.some((d) => d.k === char) ? -1 : searchResult.chars.findIndex((d) => d.k === char);
    if (idx >= 0) page = Math.floor(idx / PAGE_SIZE);

    trackEvent({ event_type: 'kanji_open', kanji_char: char });

    if (animateOpen) {
      await tick();
      if (!drawerOpening) return;
      const drawerEl = mainEl?.querySelector('.drawer') as HTMLElement | null;
      if (drawerEl && mobile) {
        slideDrawer(null, drawerEl, 0, 1, resume, false, cancelCoupledMotion);
      } else if (drawerEl && beforeRect && deckEl) {
        // Install both transforms before the next frame can show the compact layout.
        const afterRect = deckEl.getBoundingClientRect();
        const dy = beforeRect.top - afterRect.top + (beforeRect.height - afterRect.height) / 2;
        const sy = deckScaleY(beforeRect.height, afterRect.height);
        const startY = Math.min(88, Math.max(44, drawerEl.offsetHeight * 0.18));
        slideDrawer(deckEl, drawerEl, dy, sy, resume ?? { y: startY, opacity: 0.01 }, false, cancelCoupledMotion);
      } else {
        cancelCoupledMotion();
      }
    } else if (wasOpen && prevChar !== char && !prefersReducedMotion()) {
      await tick();
      const fadeTargets = mainEl?.querySelectorAll('.drawer .paper svg, .drawer .read, .drawer .words-grid');
      if (fadeTargets && fadeTargets.length) {
        for (const el of fadeTargets) {
          el.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 180, easing: MOTION_EASE });
        }
      }
    }
  }

  async function closeDrawer() {
    finishIntroNow();
    cancelPageTurn();
    if (!selectedChar || drawerClosing) return;
    const drawerEl = mainEl?.querySelector('.drawer') as HTMLElement | null;
    const finishClose = () => {
      cancelCoupledMotion();
      selectedChar = null;
      selectedDetail = null;
      keepPartId = null;
      chosenWordIdx = null;
      trail = [];
    };
    if (prefersReducedMotion() || !drawerEl) return finishClose();
    const start = drawerPose(drawerEl);
    if (!sheetOpen && (!deckEl || browsingMeaning)) return finishClose();
    const beforeRect = sheetOpen ? null : deckEl!.getBoundingClientRect();
    // An interrupted opening should close with the same placeholders still visible.
    const pending = deferDrawerContent;
    cancelCoupledMotion();
    deferDrawerContent = pending;
    drawerClosing = true;
    if (!beforeRect) {
      slideDrawer(null, drawerEl, 0, 1, start, true, finishClose);
      return;
    }
    await tick();
    if (!drawerClosing || !deckEl) return;

    const afterRect = deckEl.getBoundingClientRect();
    const dy = beforeRect.top - afterRect.top + (beforeRect.height - afterRect.height) / 2;
    const sy = deckScaleY(beforeRect.height, afterRect.height);
    slideDrawer(deckEl, drawerEl, dy, sy, start, true, finishClose);
  }

  function applyFilterKeepingDrawer() {
    finishIntroNow();
    cancelPageTurn();
    if (selectedChar) {
      const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);
      const key = activeQuery.trim().toLowerCase().normalize('NFC');
      const list = !key
        ? (scale === 'jlpt'
          ? (lvl ? allKanji.filter(permit) : allKanji)
          : allKanji.filter(permit).sort((a, b) => sortByScale(a, b, scale)))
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

  function setLevel(val: number) {
    if (scale === 'wk') wkFilter = val;
    else if (scale === 'grade') gradeFilter = val;
    else lvl = val;
    applyFilterKeepingDrawer();
  }

  function clearFilters() {
    switchScale('jlpt');
    activeMenu = null;
  }

  let shortcuts = $state(true);
  let screenWidth = $state(1024);
  let jumpDialog: HTMLDialogElement;
  let destination = $state<number | undefined>(1);
  const sheetOpen = $derived(screenWidth <= 900 && !!selectedKanji);

  function saveOption(key: string, value: boolean) {
    try { localStorage.setItem(key, value ? '1' : '0'); } catch {}
  }

  // Only the mobile sheet covers the results. Keep the desktop grid navigable.
  $effect.pre(() => {
    if (!sheetOpen) return;
    const origin = document.activeElement;
    const scrollTop = window.scrollY;
    document.body.style.top = `-${scrollTop}px`;
    document.body.classList.add('sheet-lock');
    let focusFrame = requestAnimationFrame(() => {
      focusFrame = requestAnimationFrame(() => {
        mainEl?.querySelector<HTMLElement>('.drawer-close')?.focus({ preventScroll: true });
      });
    });
    return () => {
      cancelAnimationFrame(focusFrame);
      document.body.classList.remove('sheet-lock');
      document.body.style.top = '';
      window.scrollTo({ top: scrollTop, behavior: 'instant' });
      void tick().then(() => {
        if (origin instanceof HTMLElement && origin !== document.body && origin.isConnected)
          origin.focus({ preventScroll: true });
        else mainEl?.querySelector<HTMLElement>('.tile.on, .match.chosen, .tile, .match')?.focus({ preventScroll: true });
      });
    };
  });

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

  function resetSearchPage() {
    finishIntroNow();
    cancelPageTurn();
    page = 0;
  }

  function cancelSearchDebounce() {
    if (searchDebounceTimer) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = 0;
    }
  }

  function commitSearchQuery(next = query) {
    cancelSearchDebounce();
    const changed = activeQuery.trim() !== next.trim();
    activeQuery = next;
    if (changed) resetSearchPage();
  }

  function handleQueryInput() {
    if (mode !== 'meaning') {
      commitSearchQuery(query);
      return;
    }
    ensureLexLoaded();
    if (!query.trim()) {
      commitSearchQuery('');
      return;
    }
    if (isComposing) {
      cancelSearchDebounce();
      return;
    }
    cancelSearchDebounce();
    searchDebounceTimer = window.setTimeout(() => {
      searchDebounceTimer = 0;
      commitSearchQuery(query);
    }, MEANING_DEBOUNCE_MS);
  }

  function handleCompositionStart() {
    isComposing = true;
    if (mode === 'meaning') cancelSearchDebounce();
  }

  function handleCompositionEnd() {
    isComposing = false;
    if (mode === 'meaning') handleQueryInput();
  }

  function handleQueryKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !isComposing) {
      commitSearchQuery(query);
    }
  }

  function clearSearch() {
    cancelSearchDebounce();
    query = '';
    activeQuery = '';
    resetSearchPage();
    searchInputEl?.focus();
  }

  function setMode(next: 'kanji' | 'meaning') {
    cancelSearchDebounce();
    mode = next;
    activeQuery = query;
    resetSearchPage();
    if (next === 'meaning') ensureLexLoaded();
    searchInputEl?.focus();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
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
    learnProgress.init();
    sheenMedia = window.matchMedia?.('(hover: none), (pointer: coarse), (prefers-reduced-motion: reduce)');
    try {
      shortcuts = localStorage.getItem('ke-shortcuts') !== '0';
    } catch {}
    try {
      if (localStorage.getItem(MOTION_KEY) === '0') horizonMotion = false;
      if (localStorage.getItem(JLPT_BG_KEY) === '0') horizonJlpt = false;
    } catch {}

    const sp = new URLSearchParams(window.location.search);
    const kParam = sp.get('kanji');
    const qParam = sp.get('q');
    const mParam = sp.get('mode');
    const sParam = sp.get('scale');
    const lvParam = sp.get('level');
    const wkParam = sp.get('wk');
    const grParam = sp.get('grade');
    const pgParam = sp.get('page');

    if (qParam?.trim() && (mParam === 'meaning' || (mParam !== 'kanji' && !hasHan(qParam)))) {
      void ensureLexLoaded();
    }
    const preloadPromise = kParam
      ? Promise.all([
          loadIndex(),
          loadKanjiDetail(kParam).catch(() => null),
          loadComponentMeta().catch(() => null),
        ])
      : Promise.all([loadIndex(), Promise.resolve(null), Promise.resolve(null)]);

    if (!kParam) {
      warmMeta();
      if (!qParam && !sParam && !lvParam && !wkParam && !grParam && !pgParam) void warmGridPage(0);
    }

    let introTimer = 0;
    let onLoaderDissolve: (() => void) | null = null;
    const signalPageReady = () => {
      (window as Window & { __keSignalPageReady?: () => void }).__keSignalPageReady?.();
    };

    preloadPromise
      .then(async ([payload, preDetail, preMeta]) => {
        const map = new Map<string, KanjiIndexItem>();
        for (const d of payload.kanji) map.set(d.k, d);

        if (sParam === 'jlpt' || sParam === 'wk' || sParam === 'grade') scale = sParam;
        const parsedWk = parseWkParam(wkParam);
        const parsedGrade = parseGradeParam(grParam);
        if (lvParam && /^N[1-5]$/i.test(lvParam)) {
          scale = 'jlpt';
          lvl = Number(lvParam[1]);
        } else if (parsedWk) {
          scale = 'wk';
          wkFilter = parsedWk;
        } else if (parsedGrade) {
          scale = 'grade';
          gradeFilter = parsedGrade;
        }

        const isDirectKanji = Boolean(kParam && map.has(kParam));
        const initialQuery = qParam?.trim() || (!isDirectKanji && kParam?.trim() ? kParam.trim() : '');

        // Apply index + preloaded kanji detail together so deep links render in one smooth frame
        byChar = map;
        if (preMeta) compMeta = preMeta;
        if (initialQuery) {
          const initialMode: 'kanji' | 'meaning' =
            mParam === 'kanji' || mParam === 'meaning'
              ? mParam
              : (hasHan(initialQuery) ? 'kanji' : 'meaning');
          mode = initialMode;
          query = initialQuery;
          activeQuery = initialQuery;
          if (initialMode === 'meaning') void ensureLexLoaded();
        }

        if (isDirectKanji && kParam) {
          const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);
          const sorted = scale === 'jlpt'
            ? (lvl ? payload.kanji.filter(permit) : payload.kanji)
            : payload.kanji.filter(permit).sort((a, b) => sortByScale(a, b, scale));
          const idx = sorted.findIndex((d) => d.k === kParam);
          if (idx >= 0) page = Math.floor(idx / PAGE_SIZE);
          selectedChar = kParam;
          selectedDetail = preDetail;
          indexData = payload;
          await tick();
          document.documentElement.dataset.transitionLevel = String(activeBgLevel);
          signalPageReady();
          trackEvent({ event_type: 'kanji_open', kanji_char: kParam });
        } else {
          if (pgParam && !initialQuery) {
            const permit = (d: KanjiIndexItem) => matchFilters(d, scale, lvl, wkFilter, gradeFilter);
            const total = payload.kanji.filter(permit).length;
            const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
            const req = Number(pgParam);
            if (Number.isFinite(req) && req >= 1) {
              page = Math.min(maxPage, Math.max(0, Math.trunc(req) - 1));
            }
          }
          indexData = payload;
          await tick();
          document.documentElement.dataset.transitionLevel = String(activeBgLevel);
          const loaderActive = document.documentElement.dataset.pageLoader === 'active';
          if (loaderActive && !initialQuery) {
            onLoaderDissolve = () => {
              onLoaderDissolve = null;
              introTimer = window.setTimeout(() => {
                introTimer = 0;
                runHeroIntro();
              }, 120);
            };
            window.addEventListener('ke:loader-dissolve', onLoaderDissolve, { once: true });
            signalPageReady();
          } else {
            signalPageReady();
            if (!initialQuery) runHeroIntro();
          }
        }

      })
      .catch((err) => {
        loadError = err?.message || 'Không tải được dữ liệu Kanji.';
        signalPageReady();
      });

    const onKey = (e: KeyboardEvent) => {
      if (feedbackOpen || jumpDialog?.open || (sheetOpen && e.key !== 'Escape')) return;
      if (e.key === 'Escape') {
        if (activeMenu) { activeMenu = null; return; }
        if (selectedChar) { closeDrawer(); return; }
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (shortcuts && e.key === '/') {
        e.preventDefault();
        searchInputEl?.focus();
      } else if (shortcuts && e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (!sheetOpen && !browsingMeaning && !activeMenu && (e.key === 'PageDown' || e.key === 'PageUp')) {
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
      cancelSearchDebounce();
      cancelWarmup();
      if (onLoaderDissolve) {
        window.removeEventListener('ke:loader-dissolve', onLoaderDissolve);
        onLoaderDissolve = null;
      }
      if (introTimer) {
        clearTimeout(introTimer);
        introTimer = 0;
      }
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      finishIntroNow();
      cancelPageTurn();
      cancelCoupledMotion();
      clearPreviewSeg();
      resetSheen();
      learnProgress.destroy();
    };
  });
</script>

<svelte:window bind:innerWidth={screenWidth} />

<dialog class="jump-dialog" bind:this={jumpDialog} aria-label="Đến trang">
  <form onsubmit={(event) => {
    event.preventDefault();
    if (destination && destination <= totalPages) {
      jumpDialog.close();
      goToPage(destination - 1);
    }
  }}>
    <label for="jump-page">Đến trang (1–{totalPages})</label>
    <input id="jump-page" type="number" inputmode="numeric" min="1" max={totalPages} required bind:value={destination} />
    <div><button type="button" class="quiet-btn" onclick={() => jumpDialog.close()}>Hủy</button>
    <button class="primary-btn" type="submit">Đến trang</button></div>
  </form>
</dialog>

<HorizonBackground level={activeBgLevel} motion={horizonMotion} />

<header class="app-header" inert={sheetOpen}>
  <div class="brand">
    <a class="brand-mark" href="/" aria-label="Trang chủ NikaGlow"><img src="/favicon.svg" alt="" width="38" height="38" /></a>
    <div class="brand-stack">
      <h1 class="brand-name" style="margin:0"><a href="/">Nika<span class="glow">Glow</span></a></h1>
      <button class="dictionary-trigger brand-tool" type="button" popovertarget="dictionary-guide">
        Kanji Explorer <span aria-hidden="true">⌄</span>
      </button>
    </div>
  </div>

  <div class="header-center">
    <div class="search-box" role="search" aria-label="Tra cứu Kanji">
      <div class="modes" role="group" aria-label="Kiểu tìm kiếm">
        <button type="button" aria-pressed={mode === 'kanji'} onclick={() => setMode('kanji')}>Kanji</button>
        <button type="button" aria-pressed={mode === 'meaning'} onpointerdown={() => void ensureLexLoaded()}
          onclick={() => setMode('meaning')}>Nghĩa</button>
      </div>
      <label class="search-field">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="10.5" cy="10.5" r="7.25" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          bind:this={searchInputEl}
          type="search"
          bind:value={query}
          oninput={handleQueryInput}
          oncompositionstart={handleCompositionStart}
          oncompositionend={handleCompositionEnd}
          onkeydown={handleQueryKeydown}
          autocomplete="off"
          spellcheck="false"
          placeholder={mode === 'kanji' ? 'Tìm Kanji, ví dụ 日 本 人' : 'Tìm nghĩa, Hán Việt, âm On/Kun…'}
          aria-label={mode === 'kanji' ? 'Tìm Kanji' : 'Tìm theo nghĩa'}
          aria-keyshortcuts={shortcuts ? '/' : undefined}
        />
        {#if !query && shortcuts}<kbd aria-hidden="true">/</kbd>{/if}
      </label>
      {#if query}
        <button type="button" class="search-clear" aria-label="Xóa nội dung tìm kiếm" title="Xóa nội dung tìm kiếm" onclick={clearSearch}>
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="m4 4 8 8m0-8-8 8" />
          </svg>
        </button>
      {/if}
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
    <a href="/hoc" class="hdr-btn study-entry" aria-label={learnProgress.dueCount > 0 ? `Học Kanji (${learnProgress.dueCount} chữ đến hạn)` : 'Học Kanji'}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        <path d="M8 7h8M8 11h6" />
      </svg>
      <span>Học</span>
      <span
        class="study-due"
        data-empty={learnProgress.dueCount === 0 ? '' : undefined}
        aria-hidden="true"
      >
        {learnProgress.dueCount > 0 ? learnProgress.dueCount : ''}
      </span>
    </a>
    <button type="button" class="hdr-btn icon-only" aria-label="Góp ý website" title="Góp ý website"
      onclick={() => { activeMenu = null; feedbackTarget = null; feedbackOpen = true; }}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
        <path d="M4 4h16v13H9l-5 4zM8 9h8M8 13h5" />
      </svg>
    </button>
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
    <button type="button" class="hdr-btn icon-only" aria-label="Toàn màn hình" title={shortcuts ? 'Toàn màn hình (F)' : 'Toàn màn hình'} onclick={toggleFullscreen}>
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
        <legend>Phân loại Kanji</legend>
        <LevelSwitch label="Phân loại Kanji" options={SCALE_CHOICES} value={scale} onchange={(next) => { switchScale(next); if (!browsingMeaning) activeMenu = null; }} inset />
      </fieldset>

      {#if browsingMeaning}
      <fieldset>
        <legend>{levelFilter.label}</legend>
        <LevelSwitch {...levelFilter} value={currentLevel} onchange={setLevel} inset />
      </fieldset>

      {/if}
      <div class="menu-actions">
        <button type="button" class="quiet-btn" onclick={clearFilters}>↺ Xóa bộ lọc</button>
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
      <label class="setting-row">
        <span>Chấm trạng thái học</span>
        <span class="toggle"><input type="checkbox" checked={learnProgress.showDots} onchange={(e) => learnProgress.setShowDots(e.currentTarget.checked)} /><i></i></span>
      </label>

      <div class="menu-section-title">Hiệu ứng nền</div>
      <label class="setting-row">
        <span>Chuyển động nền</span>
        <span class="toggle">
          <input type="checkbox" checked={horizonMotion} onchange={(e) => persistMotion((e.target as HTMLInputElement).checked)} />
          <i></i>
        </span>
      </label>
      <label class="setting-row">
        <span>Đổi màu theo JLPT</span>
        <span class="toggle">
          <input type="checkbox" checked={horizonJlpt} onchange={(e) => persistJlptBg((e.target as HTMLInputElement).checked)} />
          <i></i>
        </span>
      </label>

      <div class="menu-section-title">Phím tắt</div>
      <label class="setting-row">
        <span>Dùng phím / và F</span>
        <span class="toggle"><input type="checkbox" checked={shortcuts} onchange={(e) => saveOption('ke-shortcuts', shortcuts = e.currentTarget.checked)} /><i></i></span>
      </label>
      <div class="keyrow"><span>Tìm kiếm</span><kbd>/</kbd></div>
      <div class="keyrow"><span>Toàn màn hình</span><kbd>F</kbd></div>
      <div class="keyrow"><span>Đóng chi tiết Kanji</span><kbd>Esc</kbd></div>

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
  class:has-drawer={Boolean(selectedKanji) && !sheetOpen && !drawerClosing}
  class:drawer-closing={drawerClosing && !sheetOpen}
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
    <section inert={sheetOpen} id="dictionary" aria-label="Kết quả tìm kiếm">
      {#if lexLoading}
        <p style="color:var(--muted);padding:12px 0">Đang nạp từ điển tiếng Việt...</p>
      {/if}
      <div class="dict-columns" class:pending={meaningPending}>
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
                  onpointerdown={() => prefetchDetail(d.k)}
                  onfocus={() => prefetchDetail(d.k)}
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
                  <span>{row[3] ? '' : 'EN · '}{wordGloss(row)}</span>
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
      inert={sheetOpen}
      class:compact-set={totalMatches > 0 && totalMatches <= 18}
      style={`--columns:${gridColumns};--rows:${gridRows};--mobile-columns:${mobileColumns};--mobile-rows:${mobileRows}`}
      onpointerdowncapture={finishIntroNow}
    >
      <div class="deck-head">
        <LevelSwitch {...levelFilter} value={currentLevel} onchange={setLevel} />

        <div class="page-info" aria-live="polite">
          {#if totalMatches}
            <button class="page-jump" type="button" disabled={totalPages < 2} aria-haspopup="dialog"
              onclick={async () => {
                destination = page + 1;
                await tick();
                jumpDialog.showModal();
                jumpDialog.querySelector('input')?.select();
              }}>Trang <span class="pg-num"><span bind:this={pageNumSpanEl}>{displayedPage + 1}</span></span> / {totalPages}</button> · {displayedPage * PAGE_SIZE + 1}–{Math.min(totalMatches, (displayedPage + 1) * PAGE_SIZE)} / {totalMatches.toLocaleString('vi-VN')} chữ
          {:else}
            0 chữ
          {/if}
        </div>
      </div>

      {#if !totalMatches}
        <div class="stage">
          <div class="window empty-state">
            {#if /\p{Script=Latin}/u.test(activeQuery) && !hasHan(activeQuery)}
              <p>Bạn muốn tìm “{activeQuery}” theo nghĩa, âm Hán Việt hoặc romaji?</p>
              <button type="button" class="primary-btn" onclick={() => setMode('meaning')}>Tìm theo nghĩa</button>
            {:else}
            <p>{searchResult.notes.join(' · ') || 'Không có chữ phù hợp.'}</p>
              {#if filterActive}
                <button type="button" class="primary-btn" onclick={clearFilters}>Xóa bộ lọc</button>
              {:else}
                <button type="button" class="primary-btn" onclick={clearSearch}>Nhập lại</button>
              {/if}
            {/if}
          </div>
        </div>
        <div class="scrubber-nav" aria-hidden="true"></div>
      {:else}
        <div class="stage">
          {#if totalPages > 1}
            <button type="button" class="step prev" aria-label="Trang trước" disabled={page === 0} onclick={() => goToPage(page - 1)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-6 7 6 7" /></svg>
            </button>
          {/if}

          <div
            use:mobileSwipe
            bind:this={winEl}
            class="window"
            class:paged={isPaged}
            onpointermove={handleWindowPointerMove}
            onpointerleave={resetSheen}
          >
            <div class="window-sheen" aria-hidden="true" bind:this={sheenEl}></div>
            {#each gridPages as n (n)}
              <div
                class:grid={n === page}
                class:buffer={n !== page}
                class:outgoing={n === outgoingPage}
                inert={n !== page}
                aria-hidden={n !== page ? 'true' : undefined}
              >
                {#each searchResult.chars.slice(n * PAGE_SIZE, (n + 1) * PAGE_SIZE) as d, i (i)}
                  {@const studyStatus = learnProgress.showDots ? learnProgress.getStatus(d.k) : 'unseen'}
                  <a
                    href={kanjiHref(d.k)}
                    class="tile"
                    class:on={selectedChar === d.k}
                    aria-current={selectedChar === d.k ? 'true' : undefined}
                    aria-label={[d.k, readingLabel(d), d.vi[0] || d.en[0], `N${d.l}`, d.w ? `WK ${d.w}` : '', gradeLabel(d.g)].filter(Boolean).join(' · ')}
                    title={[d.k, readingLabel(d), d.vi[0] || d.en[0], `N${d.l}`, d.w ? `WK ${d.w}` : '', gradeLabel(d.g)].filter(Boolean).join(' · ')}
                    style={`--c:${JLPT_COLORS[d.l]};--p:${d.r ? Math.max(0.25, 1 - d.r / 2550) : 0.35}`}
                    onpointerenter={(event) => warmDetail(event, d.k)}
                    onpointerdown={() => prefetchDetail(d.k)}
                    onfocus={() => prefetchDetail(d.k)}
                    onpointerleave={cancelWarmup}
                    onclick={(event) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
                      event.preventDefault();
                      openKanji(d.k);
                    }}
                  >
                    {#if studyStatus !== 'unseen'}
                      <i class="study-dot" data-status={studyStatus} aria-hidden="true"></i>
                    {/if}
                    <b lang="ja">{d.k}</b>
                    <span>{readingLabel(d)}</span>
                  </a>
                {/each}
              </div>
            {/each}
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
              use:scrub
              bind:this={trackEl}
              class="track"
              class:magnifying={zoomPage !== null}
              class:few={scrubberSegments.length <= 15}
              role="slider"
              tabindex="0"
              aria-label="Trang Kanji"
              aria-valuemin={1}
              aria-valuemax={scrubberSegments.length}
              aria-valuenow={displayedPage + 1}
              style={`width:${Math.max(24, Math.min(72, scrubberSegments.length * 3.5 + 12))}%`}
              onpointerleave={clearPreviewSeg}
              onpointercancel={clearPreviewSeg}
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
                  class:current={seg.page === displayedPage}
                  style:transform={lensTransform(seg.page, zoomPage, totalPages)}
                  class:past={seg.page < page}
                  style={`flex:${seg.weight};--stripe:${seg.stripe}`}
                  aria-label={seg.label}
                  onclick={() => goToPage(seg.page)}
                  onpointerenter={(e) => e.pointerType === 'mouse' && schedulePreviewSeg(seg.page, seg.label, e.currentTarget)}
                  onpointermove={(e) => e.pointerType === 'mouse' && schedulePreviewSeg(seg.page, seg.label, e.currentTarget)}
                ></i>
              {/each}
              <span bind:this={needleEl} class="track-needle" aria-hidden="true"></span>
            </div>
            <div
              class="track-preview"
              class:show={previewVisible}
              style={`--px:${previewSeg?.leftPx ?? 0}px`}
              aria-hidden="true"
            >
              {previewSeg?.label ?? ''}
            </div>
          </nav>
        {:else}
          <div class="scrubber-nav" aria-hidden="true"></div>
        {/if}
      {/if}
    </div>
  {/if}

  {#if selectedKanji}
    {#if sheetOpen}
      <div class="sheet-backdrop" aria-hidden="true"></div>
    {/if}
    <KanjiDrawer
      kanji={selectedKanji}
      detail={deferDrawerContent ? null : selectedDetail}
      loading={detailPending || deferDrawerContent}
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
  reading={feedbackTarget ? readingLabel(feedbackTarget) : ''}
  kanjiId={feedbackTarget?.id ?? ''}
  character={feedbackTarget?.k ?? ''}
/>
