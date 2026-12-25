<script module lang="ts">
  // Geometry depends only on the dictionary entry, even across drawer mounts.
  const chipBoxCache = new Map<string, { vb: string; sw: number }>();
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { vocabularyMeaning } from '@/lib/vocabulary';
  import gsap from 'gsap';
  import Lenis from 'lenis';
  import type { ComponentChip, ComponentMeta, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import {
    JLPT_COLORS,
    cleanReadings,
    gradeLabel,
    gradeShort,
    kanjiHref,
    readingLabel,
    readingList,
  } from '@/lib/format';
  import NeighborGrid from './NeighborGrid.svelte';
  import { componentStrokePaths } from '@/lib/componentStrokes';
  import { speakJapanese } from '@/lib/speech';
  import StrokePlayer from './StrokePlayer.svelte';

  interface Props {
    kanji: KanjiIndexItem;
    detail: KanjiDetail | null;
    compMeta: ComponentMeta | null;
    byChar: Map<string, KanjiIndexItem>;
    backChar: string | null;
    keepPartId: string | null;
    chosenWordIdx: number | null;
    metaPending: boolean;
    loading: boolean;
    deferred: boolean;
    opening?: boolean;
    closing?: boolean;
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
    metaPending,
    loading,
    deferred,
    opening = false,
    closing = false,
    onClose,
    onBack,
    onPick,
    onFeedback,
  }: Props = $props();

  let partIdx = $state(0);
  let hoverChip: ComponentChip | null = $state(null);
  let wordPage = $state(0);
  let wordTrack = $state<HTMLDivElement>();
  let relPanelEl: HTMLDivElement | undefined = $state();
  let chipsEl: HTMLDivElement | undefined = $state();
  let panelLenis: Lenis | null = null;
  let tickerAttached = false;
  let speakingKey = $state<string | null>(null);
  let cancelSpeech: (() => void) | null = null;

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

  $effect.pre(() => {
    void kanji.k;
    if (!detail) return;
    if (keepPartId) {
      const idx = detail.chips.findIndex((c) => c.id === keepPartId);
      partIdx = idx >= 0 ? idx : findDictionaryPartIndex(kanji, detail);
    } else {
      partIdx = findDictionaryPartIndex(kanji, detail);
    }
    hoverChip = null;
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

  // Compute tight bounding-box viewBox on component chip SVGs (exact v43 formula)
  $effect(() => {
    const k = kanji.k;
    const det = detail;
    const container = chipsEl;
    if (!det || !container || opening || closing) return;
    if (det.chips.every((_, idx) => chipBoxCache.has(`${k}:${idx}`))) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (!container.isConnected) return;
      const boxes: { svg: SVGSVGElement; vb: string; sw: number }[] = [];
      container.querySelectorAll<SVGSVGElement>('.chip-btn svg').forEach((svg, idx) => {
        const cacheKey = `${k}:${idx}`;
        let cached = chipBoxCache.get(cacheKey);
        if (!cached) {
          const paths = [...svg.querySelectorAll<SVGPathElement>('path')];
          const fullOnly = paths.length > 0 && paths.every((p) => Number(p.dataset.start) === 0 && Number(p.dataset.end) === 1);
          let left = Infinity;
          let top = Infinity;
          let right = -Infinity;
          let bottom = -Infinity;
          if (fullOnly) {
            try {
              const g = svg.querySelector('g');
              const box = g?.getBBox();
              if (box && (box.width > 0 || box.height > 0)) {
                left = box.x;
                top = box.y;
                right = box.x + box.width;
                bottom = box.y + box.height;
              }
            } catch {}
          }
          if (!Number.isFinite(left)) {
            for (const path of paths) {
              try {
                const len = path.getTotalLength();
                const start = Number(path.dataset.start ?? 0);
                const end = Number(path.dataset.end ?? 1);
                for (let j = 0; j <= 12; j++) {
                  const pt = path.getPointAtLength(len * (start + ((end - start) * j) / 12));
                  left = Math.min(left, pt.x);
                  right = Math.max(right, pt.x);
                  top = Math.min(top, pt.y);
                  bottom = Math.max(bottom, pt.y);
                }
              } catch {}
            }
          }
          if (!Number.isFinite(left)) {
            cached = { vb: '0 0 109 109', sw: 8 };
          } else {
            const edge = Math.max(right - left, bottom - top, 1);
            cached = {
              vb: [
                (left + right) / 2 - edge * 0.62,
                (top + bottom) / 2 - edge * 0.62,
                edge * 1.24,
                edge * 1.24,
              ].join(' '),
              sw: edge * 0.085,
            };
          }
          chipBoxCache.set(cacheKey, cached);
        }
        boxes.push({ svg, ...cached });
      });
      // Finish all geometry reads before changing the SVG viewport.
      for (const { svg, vb, sw } of boxes) {
        svg.setAttribute('viewBox', vb);
        svg.setAttribute('stroke-width', String(sw));
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  });

  function lenisTick(time: number) {
    panelLenis?.raf(time * 1000);
  }

  function destroyLenis() {
    if (tickerAttached) {
      gsap.ticker.remove(lenisTick);
      tickerAttached = false;
    }
    if (panelLenis) {
      try {
        panelLenis.destroy();
      } catch {}
      panelLenis = null;
    }
  }

  // Defer Lenis initialization until drawer opening transition settles (exact v43)
  $effect(() => {
    const el = relPanelEl;
    const isOpening = opening;
    const isClosing = closing;
    void activeChip?.id;
    void neighborList.length;
    destroyLenis();
    if (isOpening || isClosing || !el || !el.firstElementChild || !neighborList.length) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const raf = requestAnimationFrame(() => {
      if (!el.isConnected || !el.firstElementChild) return;
      panelLenis = new Lenis({
        wrapper: el,
        content: el.firstElementChild as HTMLElement,
        smoothWheel: true,
        lerp: 0.16,
      });
      gsap.ticker.add(lenisTick);
      tickerAttached = true;
    });
    return () => {
      cancelAnimationFrame(raf);
      destroyLenis();
    };
  });

  onDestroy(() => {
    cancelSpeech?.();
    cancelSpeech = null;
    destroyLenis();
  });

  function speakJa(text: string, key: string) {
    if (!text) return;
    speakingKey = key;
    cancelSpeech = speakJapanese(text, () => {
      if (speakingKey === key) speakingKey = null;
    });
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
  const words = $derived.by(() => {
    if (!detail) return [];
    if (namesOnly) {
      return detail.names.map(([word, reading]) => ({
        idx: -1,
        word,
        reading,
        meaning: 'Tên người',
        vi: true,
        tag: '',
        kind: null as string | (string | null)[] | null,
      }));
    }
    return detail.words.map((w) => ({
      idx: w[0],
      word: w[2],
      reading: w[3],
      meaning: vocabularyMeaning(w[4]),
      vi: w[5],
      tag: w[6],
      kind: w[1],
    }));
  });

  const pageCount = $derived(Math.ceil(totalWords / wordLimit));
  const wordPages = $derived(Array.from({ length: pageCount }, (_, page) =>
    words.slice(page * wordLimit, (page + 1) * wordLimit)));

  // A search result may open the drawer directly on a later vocabulary page.
  $effect(() => {
    if (!detail || !wordTrack) return;
    const index = chosenWordIdx === null ? -1 : detail.words.findIndex(w => w[0] === chosenWordIdx);
    const start = Math.max(0, Math.floor(index / wordLimit));
    wordPage = start;
    wordTrack.scrollTo({ left: start * wordTrack.clientWidth, behavior: 'instant' });
  });

  function turnWords(direction: number) {
    if (!wordTrack) return;
    const next = Math.max(0, Math.min(pageCount - 1, wordPage + direction));
    wordTrack.scrollTo({
      left: next * wordTrack.clientWidth,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  function syncWordPage() {
    if (!wordTrack?.clientWidth || !pageCount) return;
    wordPage = Math.max(0, Math.min(pageCount - 1, Math.round(wordTrack.scrollLeft / wordTrack.clientWidth)));
  }

  function badgeText(tag: string): string {
    // Hidden "Chưa xếp JLPT" per MVP v43 decision — only real usage tags show.
    return tag || '';
  }

</script>

<section class="drawer" aria-busy={loading || metaPending} class:revealed={deferred && !!detail} class:opening class:closing aria-label={`Chi tiết chữ ${kanji.k}`}>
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
            <span title={`WaniKani cấp ${kanji.w}`}>· WaniKani {kanji.w}</span>
          {/if}
          {#if gradeShort(kanji.g)}
            <span title={gradeLabel(kanji.g)}>· {gradeLabel(kanji.g)}</span>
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
            <span>· Hạng {kanji.r}</span>
          {/if}
        </div>

        <div class="identity-row">
          <div>
            <h2 title={readingList(kanji)}>{readingLabel(kanji)}</h2>
            <p class="read-meaning" title={kanji.vi.join(' · ')}>
              {kanji.vi[0] ?? `EN · ${kanji.en[0] ?? 'Chưa có nghĩa'}`}
            </p>
          </div>

          {#if loading}
            <div class="chips" aria-hidden="true">
              {#each Array(3) as _}<span class="chip-btn drawer-placeholder"></span>{/each}
            </div>
          {:else if chips.length}
            <div class="chips" bind:this={chipsEl} aria-label="Thành phần cấu tạo">
              {#each chips as chip, i}
                {@const cachedBox = chipBoxCache.get(`${kanji.k}:${i}`)}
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
                  <svg viewBox={cachedBox?.vb ?? '0 0 109 109'} stroke-width={cachedBox?.sw ?? 8} aria-hidden="true">
                    {#if detail}
                      <g>
                        {#each componentStrokePaths(chip, detail.paths) as seg}
                          <path
                            pathLength="1"
                            data-start={seg.start}
                            data-end={seg.end}
                            d={seg.d}
                            stroke-dasharray={seg.start || seg.end !== 1 ? `${seg.end - seg.start} 2` : undefined}
                            stroke-dashoffset={seg.start || seg.end !== 1 ? `${-seg.start}` : undefined}
                          />
                        {/each}
                      </g>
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
              <span class="sound-label">On</span>
              {#each cleanReadings(kanji.o) as r}
                <button
                  type="button"
                  class="reading-pill on"
                  class:speaking={speakingKey === `on:${r}`}
                  lang="ja"
                  onclick={() => speakJa(r, `on:${r}`)}
                  title="Nhấn để nghe phát âm"
                >
                  {r}
                </button>
              {/each}
            </div>
          {/if}
          {#if cleanReadings(kanji.u).length}
            <div class="reading-line" title="Âm Kun · Hiragana">
              <span class="sound-label">Kun</span>
              {#each cleanReadings(kanji.u) as r}
                <button
                  type="button"
                  class="reading-pill kun"
                  class:speaking={speakingKey === `kun:${r}`}
                  lang="ja"
                  onclick={() => speakJa(r, `kun:${r}`)}
                  title="Nhấn để nghe phát âm"
                >
                  {r}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>

    <div class="vocab-block">
      <div class="vocab-head">
        <h3>{namesOnly ? 'Tên riêng' : 'Từ vựng'}</h3>
        {#if detail && !loading}
          <span class="vocab-count" aria-live="polite">
            {pageCount ? `${wordPage + 1}/${pageCount} - ${totalWords}` : totalWords}
          </span>
        {/if}
        {#if pageCount > 1}
          <button
            type="button"
            class="pager-mini"
            aria-label="Nhóm từ trước"
            disabled={wordPage === 0}
            onclick={() => turnWords(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            class="pager-mini"
            aria-label="Nhóm từ sau"
            disabled={wordPage + 1 >= pageCount}
            onclick={() => turnWords(1)}
          >
            ›
          </button>
        {/if}
        <div class="drawer-util-links">
          <a class="mini-link" href={kanjiHref(kanji.k)}>Chi tiết</a>
          <button type="button" class="mini-link" onclick={() => onFeedback(kanji)}>Góp ý</button>
        </div>
      </div>

      {#if loading || !detail}
        <div class="words-grid">
          {#if loading}
            {#each Array(wordLimit) as _}<div class="drawer-placeholder" aria-hidden="true"></div>{/each}
          {:else}
            <button type="button" class="mini-link" onclick={() => onPick(kanji.k, keepPartId, chosenWordIdx)}>Tải lại chi tiết</button>
          {/if}
        </div>
      {:else}
        <div class="drawer-word-track" bind:this={wordTrack} onscroll={syncWordPage}
          role="group" aria-label={namesOnly ? 'Tên riêng' : 'Từ vựng'}>
          {#each wordPages as group, pageIndex}
            <div class="words-grid">
              {#each group as w, j}
                {@const wKey = `word:${pageIndex * wordLimit + j}:${w.word}`}
                {@const dotColor = w.kind === 'on' ? '#6ba8ff' : w.kind === 'kun' ? '#4fd1b5' : ''}
                <button
                  type="button"
                  class="word-card"
                  class:chosen={chosenWordIdx !== null && w.idx === chosenWordIdx}
                  class:speaking={speakingKey === wKey}
                  onclick={() => speakJa(w.reading || w.word, wKey)}
                >
                  {#if w.reading}
                    <span class="word-tip" aria-hidden="true">
                      {#if dotColor}
                        <i style={`--tip-dot:${dotColor}`}></i>
                      {/if}
                      {w.reading}
                    </span>
                  {/if}
                  <b lang="ja">{w.word}</b>
                  <span class="word-gloss">
                    {#if badgeText(w.tag)}
                      <em class="usage-badge">{badgeText(w.tag)}</em>
                    {/if}
                    {w.vi ? '' : 'EN · '}{w.meaning}
                  </span>
                  <span class="sr-only">Nghe phát âm {w.reading || w.word}</span>
                  <span class="word-audio" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M13 4.863c0-1.158-1.367-1.787-2.25-1.036L6.86 7.136a1.5 1.5 0 0 1-.973.357H4.5A2.5 2.5 0 0 0 2 10v4a2.5 2.5 0 0 0 2.5 2.5h1.387c.357 0 .703.128.973.357l3.89 3.309c.883.751 2.25.122 2.25-1.036z" />
                      <path d="M16.5 8.5a5 5 0 0 1 0 7m2.8-9.5a8.5 8.5 0 0 1 0 12" />
                    </svg>
                  </span>
                </button>
              {/each}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>

  <div class="drawer-right">
    <div class="relation-head">
      {#if backChar}
        <button type="button" class="back-btn" onclick={onBack} aria-label="Quay lại">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 12H4m0 0 6-6m-6 6 6 6" />
          </svg>
          {backChar}
        </button>
      {/if}
      {#if activeChip && compMeta}
        <strong>
          {activeChip.id === 'extra' ? '' : 'Cùng thành phần'}
          {#if compMeta?.images[activeChip.id]}
            <img class="symbol-img" src={compMeta.images[activeChip.id]} alt={symbolText(activeChip.id)} />
          {:else}
            <b lang="ja">{symbolText(activeChip.id)}</b>
          {/if}
        </strong>
        <small>· {neighborList.length} chữ</small>
      {/if}
    </div>

    <div class="rel-panel" bind:this={relPanelEl}>
      {#if loading || metaPending}
        <div class="results-grid" aria-hidden="true">
          {#each Array(14) as _}<div class="drawer-placeholder"></div>{/each}
        </div>
      {:else if !detail || !compMeta}
        <p style="color:var(--muted);font-size:13px">Chưa có dữ liệu liên quan.</p>
      {:else if activeChip?.id === 'extra'}
        <p style="color:var(--muted);font-size:13px">Các nét này nằm ngoài nhóm thành phần WaniKani.</p>
      {:else if !neighborList.length}
        <p style="color:var(--muted);font-size:13px">Chưa tìm thấy chữ khác trong nhóm này.</p>
      {:else}
        <NeighborGrid
          items={neighborList}
          componentId={activeChip?.id}
          panel={relPanelEl}
          paused={opening || closing}
          deferList={opening}
          onPick={char => onPick(char, activeChip?.id ?? null, null)}
        />
      {/if}
    </div>
  </div>
</section>
