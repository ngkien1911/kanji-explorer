<script lang="ts">
  import { pullToDismiss } from '@/lib/pullToDismiss';
  import { onDestroy } from 'svelte';
  import gsap from 'gsap';
  import Lenis from 'lenis';
  import type { ComponentMeta, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import { kanjiHref } from '@/lib/format';
  import DrawerHeader from './DrawerHeader.svelte';
  import VocabularyPager from './VocabularyPager.svelte';
  import NeighborGrid from './NeighborGrid.svelte';
  import { speakJapanese } from '@/lib/speech';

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
  let relPanelEl: HTMLDivElement | undefined = $state();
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
  });

  const activeChip = $derived(chips[partIdx] ?? null);
  const dictPartIdx = $derived(findDictionaryPartIndex(kanji, detail));

  const neighborList = $derived.by(() => {
    if (!activeChip || activeChip.id === 'extra' || !compMeta) return [];
    const chars = compMeta.exact[activeChip.id] || '';
    return [...chars]
      .map((ch) => byChar.get(ch))
      .filter((d): d is KanjiIndexItem => Boolean(d && d.k !== kanji.k))
      .sort((a, b) => b.l - a.l || (a.r || 9999) - (b.r || 9999));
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
    if (window.matchMedia('(max-width: 900px), (prefers-reduced-motion: reduce)').matches) return;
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

  function symbolText(id: string): string {
    if (id === 'extra') return 'Nét khác';
    const meta = compMeta?.labels[id];
    return meta ? meta[0] || meta[1] : id;
  }

</script>

<section use:pullToDismiss={() => onClose()} class="drawer" aria-busy={loading || metaPending} class:revealed={deferred && !!detail} class:opening class:closing aria-label={`Chi tiết chữ ${kanji.k}`}>
  <button type="button" class="drawer-close" onclick={onClose} aria-label="Đóng thông tin" title="Đóng (Esc)">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="m18 6-12 12M6 6l12 12" />
    </svg>
  </button>

  <div class="drawer-left">
    <DrawerHeader {kanji} {detail} {loading} paused={opening || closing} bind:partIdx
      {dictPartIdx} {speakingKey} {speakJa} />
    <VocabularyPager {detail} {loading} {chosenWordIdx} {speakingKey} {speakJa}
      retry={() => onPick(kanji.k, keepPartId, chosenWordIdx)}>
      {#snippet links()}
        <div class="drawer-util-links">
          <a class="mini-link" href={kanjiHref(kanji.k)}>Chi tiết</a>
          <button type="button" class="mini-link" onclick={() => onFeedback(kanji)}>Góp ý</button>
        </div>
      {/snippet}
    </VocabularyPager>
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
          onPick={char => onPick(char, activeChip?.id ?? null, null)}
        />
      {/if}
    </div>
  </div>
</section>
