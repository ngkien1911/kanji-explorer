<script lang="ts">
  import type { KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import { JLPT_COLORS, kanjiHref } from '@/lib/format';
  import { componentStrokePaths } from '@/lib/componentStrokes';
  import { loadKanjiDetail, getCachedKanjiDetail } from '@/lib/dataClient';

  interface Props {
    items: Pick<KanjiIndexItem, 'k' | 'h' | 'l'>[];
    componentId?: string;
    panel?: HTMLDivElement | null;
    paused?: boolean;
    onPick?: (char: string) => void;
  }

  let { items, componentId, panel = null, paused = false, onPick }: Props = $props();
  let relGridEl: HTMLDivElement | undefined = $state();
  let neighborDetails = $state<Record<string, KanjiDetail | null>>({});

  // Keep SVG work off the opening timeline and limit concurrent chunk requests.
  $effect(() => {
    const grid = relGridEl;
    const list = items;
    if (paused || !list.length || !grid) return;

    let stopped = false;
    let observer: IntersectionObserver | undefined;
    const queue: string[] = [];
    let busy = false;
    async function drain() {
      if (busy || stopped) return;
      busy = true;
      while (queue.length && !stopped) {
        await new Promise(requestAnimationFrame);
        if (stopped) return;
        await Promise.all(queue.splice(0, 3).map(async char => {
          const data = getCachedKanjiDetail(char) ?? await loadKanjiDetail(char).catch(() => null);
          if (!stopped) neighborDetails[char] = data;
        }));
      }
      busy = false;
    }

    const timer = window.setTimeout(() => {
      if (typeof IntersectionObserver === 'undefined') {
        queue.push(...list.map(item => item.k));
        void drain();
        return;
      }
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const char = (entry.target as HTMLElement).dataset.k;
          if (char) queue.push(char);
          observer?.unobserve(entry.target);
        }
        void drain();
      }, { root: panel, rootMargin: '140px' });
      for (const card of Array.from(grid.children)) observer.observe(card);
    }, panel ? 150 : 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  });
</script>

<div class="results-grid" bind:this={relGridEl}>
  {#each items as nb, i (nb.k)}
    {@const cached = i < 14 ? getCachedKanjiDetail(nb.k) : null}
    {@const nbDetail = cached ?? neighborDetails[nb.k]}
    {@const nbChip = nbDetail?.chips.find((c) => c.id === componentId)}
    <svelte:element
      this={onPick ? 'button' : 'a'}
      type={onPick ? 'button' : undefined}
      href={onPick ? undefined : kanjiHref(nb.k)}
      class="rel-card"
      data-k={nb.k}
      aria-label={`${nb.k} · ${nb.h || nb.k} · N${nb.l}`}
      aria-busy={nbDetail === undefined}
      style={`--jlpt:${JLPT_COLORS[nb.l]}`}
      title={`${nb.k} · ${nb.h || nb.k} · N${nb.l}`}
      onclick={onPick ? () => onPick?.(nb.k) : undefined}
    >
      {#if nbDetail?.paths.length}
        <svg class:rel-reveal={!cached} viewBox="0 0 109 109" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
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
      {:else if nbDetail === undefined}
        <i class="rel-loading" aria-hidden="true">{nb.k}</i>
      {:else}
        <i class="rel-fallback" lang="ja" aria-hidden="true">{nb.k}</i>
      {/if}
      <span>{nb.h || `N${nb.l}`}</span>
    </svelte:element>
  {/each}
</div>
