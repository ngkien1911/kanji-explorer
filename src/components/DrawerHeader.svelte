<script lang="ts">
  import type { ComponentChip, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import { JLPT_COLORS, cleanReadings, gradeLabel, gradeShort, readingLabel, readingList } from '@/lib/format';
  import StrokePlayer from './StrokePlayer.svelte';
  import ComponentChips from './ComponentChips.svelte';

  let { kanji, detail, loading, paused, partIdx = $bindable(), dictPartIdx, speakingKey, speakJa }: {
    kanji: KanjiIndexItem;
    detail: KanjiDetail | null;
    loading: boolean;
    paused: boolean;
    partIdx: number;
    dictPartIdx: number;
    speakingKey: string | null;
    speakJa: (text: string, key: string) => void;
  } = $props();
  let hoverChip = $state<ComponentChip | null>(null);
  const chips = $derived(detail?.chips ?? []);
  const shownHighlight = $derived(hoverChip ?? chips[partIdx] ?? null);
  $effect.pre(() => {
    void detail;
    hoverChip = null;
  });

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

</script>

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
      {:else if detail?.chips.length}
        <ComponentChips char={kanji.k} {detail} {paused} bind:partIdx bind:hoverChip />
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
