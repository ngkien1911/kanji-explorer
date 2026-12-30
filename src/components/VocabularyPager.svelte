<script lang="ts">
  import type { KanjiDetail } from '@/lib/types';
  import { vocabularyMeaning } from '@/lib/vocabulary';

  let { detail, loading, chosenWordIdx, speakingKey, speakJa, retry, links }: {
    detail: KanjiDetail | null;
    loading: boolean;
    chosenWordIdx: number | null;
    speakingKey: string | null;
    speakJa: (text: string, key: string) => void;
    retry: () => void;
    links: import('svelte').Snippet;
  } = $props();
  let wordTrack = $state<HTMLDivElement>();
  const wordLimit = 6;
  const startPage = $derived(chosenWordIdx === null || !detail ? 0 :
    Math.max(0, Math.floor(detail.words.findIndex(w => w[0] === chosenWordIdx) / wordLimit)));
  let wordPage = $state(0);
  $effect.pre(() => {
    void detail;
    wordPage = startPage;
  });
  // The first page needs no layout read. Search can target a later page.
  $effect(() => {
    const track = wordTrack;
    const page = startPage;
    if (!track || !page) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) return;
      observer.disconnect();
      track.scrollLeft = page * entry.contentRect.width;
    });
    observer.observe(track);
    return () => observer.disconnect();
  });

  const namesOnly = $derived(Boolean(detail && !detail.words.length && detail.names.length));
  const totalWords = $derived(detail ? (namesOnly ? detail.names.length : detail.words.length) : 0);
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
    {@render links()}
  </div>

  {#if loading || !detail}
    <div class="words-grid">
      {#if loading}
        {#each Array(wordLimit) as _}<div class="drawer-placeholder" aria-hidden="true"></div>{/each}
      {:else}
        <button type="button" class="mini-link" onclick={retry}>Tải lại chi tiết</button>
      {/if}
    </div>
  {:else}
    {#key [detail, chosenWordIdx]}
      <div class="drawer-word-track" bind:this={wordTrack} onscroll={syncWordPage}
        role="group" aria-label={namesOnly ? 'Tên riêng' : 'Từ vựng'}>
        {#each wordPages as group, pageIndex}
          <div class="words-grid">
            {#each Math.abs(pageIndex - wordPage) <= 1 ? group : [] as w, j}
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
    {/key}
  {/if}
</div>
