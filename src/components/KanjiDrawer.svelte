<script lang="ts">
  import { onDestroy } from 'svelte';
  import Lenis from 'lenis';
  import type { ComponentChip, ComponentMeta, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import { loadKanjiDetail, getCachedKanjiDetail } from '@/lib/dataClient';
  import {
    JLPT_COLORS,
    cleanReadings,
    gradeLabel,
    gradeShort,
    kanjiHref,
    readingLabel,
    readingList,
    toneName,
  } from '@/lib/format';
  import StrokePlayer from './StrokePlayer.svelte';

  interface Props {
    kanji: KanjiIndexItem;
    detail: KanjiDetail | null;
    compMeta: ComponentMeta | null;
    byChar: Map<string, KanjiIndexItem>;
    backChar: string | null;
    keepPartId: string | null;
    chosenWordIdx: number | null;
    onClose: () => void;
    onBack: () => void;
    onPick: (char: string, keepPartId?: string | null, wordIdx?: number | null) => void;
    onFeedback: (kanji: KanjiIndexItem) => void;
  }

  let {
    kanji,
    detail,
    compMeta,
    byChar,
    backChar,
    keepPartId,
    chosenWordIdx,
    onClose,
    onBack,
    onPick,
    onFeedback,
  }: Props = $props();

  let partIdx = $state(0);
  let hoverChip: ComponentChip | null = $state(null);
  let wordStart = $state(0);
  let relPanelEl: HTMLDivElement | undefined = $state();
  let neighborDetails = $state<Record<string, KanjiDetail>>({});
  let panelLenis: Lenis | null = null;
  let rafId = 0;

  const chips = $derived(detail?.chips ?? []);

  function findDictionaryPartIndex(d: KanjiIndexItem, det: KanjiDetail | null): number {
    if (!det?.chips.length) return 0;
    if (det.alternateRadical) {
      const idx = det.chips.findIndex((c) => c.id === det.alternateRadical?.id);
      if (idx >= 0) return idx;
    }
    const variants: Record<string, string> = {
      刀: '刂', 火: '灬', 水: '氵', 人: 'ｲ亻', 手: '扌', 心: '忄', 犬: '犭',
      艸: '艹', 示: 'ネ礻', 衣: '衤', 邑: '阝', 阜: '阝', 辵: '⻌辶', 竹: '⺮',
      玉: '王', 糸: '糹', 食: '飠', 金: '釒', 言: '訁', 足: '𧾷',
    };
    let idx = det.chips.findIndex((c) => c.name === d.rad);
    if (idx < 0 && variants[d.rad]) {
      idx = det.chips.findIndex((c) => variants[d.rad].includes(c.name));
    }
    return idx >= 0 ? idx : 0;
  }

  $effect(() => {
    void kanji.k;
    if (!detail) return;
    if (keepPartId) {
      const idx = detail.chips.findIndex((c) => c.id === keepPartId);
      partIdx = idx >= 0 ? idx : findDictionaryPartIndex(kanji, detail);
    } else {
      partIdx = findDictionaryPartIndex(kanji, detail);
    }
    hoverChip = null;
    if (chosenWordIdx !== null) {
      const found = detail.words.findIndex((w) => w[0] === chosenWordIdx);
      wordStart = found >= 0 ? Math.floor(found / 6) * 6 : 0;
    } else {
      wordStart = 0;
    }
  });

  const activeChip = $derived(chips[partIdx] ?? null);
  const shownHighlight = $derived(hoverChip ?? activeChip);
  const dictPartIdx = $derived(findDictionaryPartIndex(kanji, detail));

  const neighborList = $derived.by(() => {
    if (!activeChip || activeChip.id === 'extra' || !compMeta) return [];
    const chars = compMeta.exact[activeChip.id] || '';
    return [...chars]
      .map((ch) => byChar.get(ch))
      .filter((d): d is KanjiIndexItem => Boolean(d && d.k !== kanji.k))
      .sort((a, b) => b.l - a.l || (a.r || 9999) - (b.r || 9999));
  });

  // Load SVG details lazily for visible neighbors
  $effect(() => {
    const list = neighborList;
    if (!list.length) return;
    const initial = list.slice(0, 30);
    for (const item of initial) {
      const cached = getCachedKanjiDetail(item.k);
      if (cached) {
        if (!neighborDetails[item.k]) neighborDetails[item.k] = cached;
      } else {
        loadKanjiDetail(item.k).then((d) => {
          if (d) neighborDetails = { ...neighborDetails, [item.k]: d };
        }).catch(() => {});
      }
    }
  });

  function destroyLenis() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (panelLenis) {
      panelLenis.destroy();
      panelLenis = null;
    }
  }

  $effect(() => {
    const el = relPanelEl;
    destroyLenis();
    if (!el || !el.firstElementChild) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    panelLenis = new Lenis({
      wrapper: el,
      content: el.firstElementChild as HTMLElement,
      smoothWheel: true,
      lerp: 0.14,
    });
    const loop = (time: number) => {
      panelLenis?.raf(time);
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => destroyLenis();
  });

  onDestroy(() => destroyLenis());

  function speakJa(text: string) {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch {
      // Ignore speech errors on unsupported devices.
    }
  }

  function handleStrokeHover(strokeNum: number | null) {
    if (strokeNum === null) {
      hoverChip = null;
      return;
    }
    const found = chips.find((c) => c.ids.includes(strokeNum) || c.segments.some(([n]) => n === strokeNum));
    hoverChip = found ?? null;
  }

  function handleStrokeClick(strokeNum: number) {
    const idx = chips.findIndex((c) => c.ids.includes(strokeNum) || c.segments.some(([n]) => n === strokeNum));
    if (idx >= 0) {
      partIdx = idx;
      hoverChip = null;
    }
  }

  function symbolText(id: string): string {
    if (id === 'extra') return 'Nét khác';
    const meta = compMeta?.labels[id];
    return meta ? meta[0] || meta[1] : id;
  }

  const namesOnly = $derived(Boolean(detail && !detail.words.length && detail.names.length));
  const totalWords = $derived(detail ? (namesOnly ? detail.names.length : detail.words.length) : 0);
  const wordLimit = 6;
  const visibleWords = $derived.by(() => {
    if (!detail) return [];
    if (namesOnly) {
      return detail.names.slice(wordStart, wordStart + wordLimit).map(([word, reading]) => ({
        idx: -1,
        word,
        reading,
        meaning: 'Tên người',
        vi: true,
        tag: '',
        kind: null as string | (string | null)[] | null,
      }));
    }
    return detail.words.slice(wordStart, wordStart + wordLimit).map((w) => ({
      idx: w[0],
      word: w[2],
      reading: w[3],
      meaning: w[4],
      vi: w[5],
      tag: w[7],
      kind: w[1],
    }));
  });

  function badgeText(tag: string): string {
    // Hidden "Chưa xếp JLPT" per MVP v43 decision — only real usage tags show.
    return tag || '';
  }

  function componentStrokePaths(chip: ComponentChip, paths: string[]) {
    return [
      ...chip.ids.map((n) => ({ n, start: 0, end: 1, d: paths[n - 1] })),
      ...chip.segments.map(([n, start, end]) => ({ n, start, end, d: paths[n - 1] })),
    ].filter((x) => Boolean(x.d));
  }
</script>

<section class="drawer" aria-label={`Chi tiết chữ ${kanji.k}`}>
  <button type="button" class="drawer-close" onclick={onClose} aria-label="Đóng thông tin" title="Đóng (Esc)">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="m18 6-12 12M6 6l12 12" />
    </svg>
  </button>

  <div class="drawer-left">
    <div class="focus-row">
      <StrokePlayer
        char={kanji.k}
        paths={detail?.paths ?? []}
        highlight={shownHighlight}
        interactive={true}
        onStrokeHover={handleStrokeHover}
        onStrokeClick={handleStrokeClick}
      />

      <div class="read">
        <div class="read-meta">
          <i class="dot" style={`background:${JLPT_COLORS[kanji.l]}`}></i>
          <span>N{kanji.l}</span>
          {#if kanji.w}
            <span title={`WaniKani cấp ${kanji.w}`}>· WK {kanji.w}</span>
          {/if}
          {#if gradeShort(kanji.g)}
            <span title={gradeLabel(kanji.g)}>· {gradeShort(kanji.g)}</span>
          {/if}
          <span>· {kanji.n} nét ·</span>
          <button
            type="button"
            class="radpick"
            aria-pressed={partIdx === dictPartIdx}
            onclick={() => (partIdx = dictPartIdx)}
            title={`Bộ từ điển #${kanji.rn} ${kanji.rad}`}
          >
            Bộ {kanji.rad}{#if detail?.alternateRadical} · tô {detail.alternateRadical.symbol}{/if}
          </button>
          {#if kanji.r}
            <span>· #{kanji.r}</span>
          {/if}
        </div>

        <div class="identity-row">
          <div>
            <h2 title={readingList(kanji)}>{readingLabel(kanji)}</h2>
            <p class="read-meaning" title={kanji.vi.join(' · ')}>
              {kanji.vi[0] ?? `EN · ${kanji.en[0] ?? 'Chưa có nghĩa'}`}
            </p>
          </div>

          {#if chips.length}
            <div class="chips" aria-label="Thành phần cấu tạo">
              {#each chips as chip, i}
                <button
                  type="button"
                  class="chip-btn"
                  lang="ja"
                  title={chip.name === chip.title ? chip.name : `${chip.name} · ${chip.title}`}
                  aria-pressed={i === partIdx}
                  onclick={() => (partIdx = i)}
                  onpointerenter={() => (hoverChip = chip)}
                  onpointerleave={() => (hoverChip = null)}
                >
                  <span class="sr-only">{chip.name}</span>
                  <svg viewBox="0 0 109 109" stroke-width="8" aria-hidden="true">
                    {#if detail}
                      {#each componentStrokePaths(chip, detail.paths) as seg}
                        <path
                          pathLength="1"
                          d={seg.d}
                          stroke-dasharray={seg.start || seg.end !== 1 ? `${seg.end - seg.start} 2` : undefined}
                          stroke-dashoffset={seg.start || seg.end !== 1 ? `${-seg.start}` : undefined}
                        />
                      {/each}
                    {/if}
                  </svg>
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="reading-groups">
          {#if cleanReadings(kanji.o).length}
            <div class="reading-line" title="Âm On · Katakana">
              {#each cleanReadings(kanji.o) as r}
                <button type="button" class="reading-pill on" lang="ja" onclick={() => speakJa(r)} title="Nhấn để nghe phát âm">
                  {r}
                </button>
              {/each}
            </div>
          {/if}
          {#if cleanReadings(kanji.u).length}
            <div class="reading-line" title="Âm Kun · Hiragana">
              {#each cleanReadings(kanji.u) as r}
                <button type="button" class="reading-pill kun" lang="ja" onclick={() => speakJa(r)} title="Nhấn để nghe phát âm">
                  {r}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="drawer-util-links">
          <a class="mini-link" href={kanjiHref(kanji.k)}>Trang chi tiết ↗</a>
          <button type="button" class="mini-link" onclick={() => onFeedback(kanji)}>Góp ý / Báo lỗi</button>
        </div>
      </div>
    </div>

    <div class="vocab-block">
      <div class="vocab-head">
        <h3>{namesOnly ? 'Tên riêng' : 'Từ vựng'}</h3>
        <span aria-live="polite">
          {#if totalWords > wordLimit}
            {wordStart + 1}–{Math.min(totalWords, wordStart + wordLimit)} / {totalWords}
          {:else}
            {totalWords}
          {/if}
        </span>
        {#if totalWords > wordLimit}
          <button
            type="button"
            class="pager-mini"
            aria-label="Nhóm từ trước"
            disabled={wordStart === 0}
            onclick={() => (wordStart = Math.max(0, wordStart - wordLimit))}
          >
            ‹
          </button>
          <button
            type="button"
            class="pager-mini"
            aria-label="Nhóm từ sau"
            disabled={wordStart + wordLimit >= totalWords}
            onclick={() => (wordStart = wordStart + wordLimit)}
          >
            ›
          </button>
        {/if}
      </div>

      <div class="words-grid">
        {#each visibleWords as w}
          <button
            type="button"
            class="word-card"
            class:chosen={chosenWordIdx !== null && w.idx === chosenWordIdx}
            title={[w.word, w.reading, w.meaning, toneName(w.kind)].filter(Boolean).join(' · ')}
            onclick={() => speakJa(w.reading || w.word)}
          >
            <b lang="ja">{w.word}</b>
            <span class="word-reading" lang="ja">{w.reading}</span>
            <span class="word-gloss">
              {#if badgeText(w.tag)}
                <em class="usage-badge">{badgeText(w.tag)}</em>
              {/if}
              {w.vi ? '' : 'EN · '}{w.meaning}
            </span>
          </button>
        {/each}
      </div>
    </div>
  </div>

  <div class="drawer-right">
    <div class="relation-head">
      {#if backChar}
        <button type="button" class="back-btn" onclick={onBack} aria-label="Quay lại">← {backChar}</button>
      {/if}
      {#if activeChip}
        <strong>
          {activeChip.id === 'extra' ? '' : 'Cùng thành phần'}
          {#if compMeta?.images[activeChip.id]}
            <img class="symbol-img" src={compMeta.images[activeChip.id]} alt={symbolText(activeChip.id)} />
          {:else}
            <span lang="ja">{symbolText(activeChip.id)}</span>
          {/if}
        </strong>
        <small>· {neighborList.length} chữ</small>
      {/if}
    </div>

    <div class="rel-panel" bind:this={relPanelEl}>
      {#if activeChip?.id === 'extra'}
        <p style="color:var(--muted);font-size:13px">Các nét này nằm ngoài nhóm thành phần WaniKani.</p>
      {:else if !neighborList.length}
        <p style="color:var(--muted);font-size:13px">Chưa tìm thấy chữ khác trong nhóm này.</p>
      {:else}
        <div class="results-grid">
          {#each neighborList as nb}
            {@const nbDetail = neighborDetails[nb.k]}
            {@const nbChip = activeChip ? nbDetail?.chips.find((c) => c.id === activeChip.id) : null}
            <button
              type="button"
              class="rel-card"
              style={`--jlpt:${JLPT_COLORS[nb.l]}`}
              title={`${nb.k} · ${readingLabel(nb)} · N${nb.l}`}
              onclick={() => onPick(nb.k, activeChip?.id ?? null, null)}
            >
              {#if nbDetail}
                <svg viewBox="0 0 109 109" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <g stroke="#6c7f8c">
                    {#each nbDetail.paths as d}
                      <path {d} />
                    {/each}
                  </g>
                  {#if nbChip}
                    <g stroke="#116ca9">
                      {#each componentStrokePaths(nbChip, nbDetail.paths) as seg}
                        <path
                          pathLength="1"
                          d={seg.d}
                          stroke-dasharray={seg.start || seg.end !== 1 ? `${seg.end - seg.start} 2` : undefined}
                          stroke-dashoffset={seg.start || seg.end !== 1 ? `${-seg.start}` : undefined}
                        />
                      {/each}
                    </g>
                  {/if}
                </svg>
              {:else}
                <span style="font-family:var(--jp);font-size:26px;font-weight:700;line-height:40px">{nb.k}</span>
              {/if}
              <span>{nb.h || `N${nb.l}`}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</section>
