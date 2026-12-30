<script lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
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
  type Preview = Pick<KanjiDetail, 'paths' | 'chips'>;
  const neighborDetails = new SvelteMap<string, Preview | null>();
  // Keep all links in static dictionary pages. In the drawer, grow the
  // grid one batch at a time as the last row approaches the viewport.
  const batchSize = 12;
  let limit = $state(batchSize);
  $effect.pre(() => {
    void items;
    limit = batchSize;
  });
  const renderedItems = $derived(onPick ? items.slice(0, limit) : items);
  let observer: IntersectionObserver | undefined;
  function observeCard(node: HTMLElement) {
    observer?.observe(node);
    return { destroy: () => observer?.unobserve(node) };
  }

  // Fetch strokes only, without vocabulary. Use the original dictionary
  // loader for cards beyond the preview or when the small bundle fails.
  const previews = $derived.by(() => {
    if (paused || typeof window === 'undefined' || !componentId || !panel || !items.length) return null;
    return fetch('/data/related/' + encodeURIComponent(componentId) + '.json', { priority: 'low' })
      .then(async r => r.ok ? await r.json() as Record<string, Preview> : null)
      .catch(() => null);
  });

  // Keep SVG work off the opening timeline and limit concurrent chunk requests.
  $effect(() => {
    const grid = relGridEl;
    const list = items;
    const batch = previews;
    if (paused || !list.length || !grid) return;

    let stopped = false;
    const queue: string[] = [];
    // Keep network requests independent of rendering. Commit at most two SVGs
    // per frame, dropping to one if the previous frame missed its deadline.
    const ready: [string, Preview | null][] = [];
    let frame = 0;
    let lastFrame = 0;
    let pending = 0;
    function flush(now: number) {
      const limit = now - lastFrame > 20 ? 1 : 2;
      lastFrame = now;
      for (const [char, data] of ready.splice(0, limit)) neighborDetails.set(char, data);
      frame = 0;
      drain();
    }
    async function loadCard(char: string) {
      const cached = getCachedKanjiDetail(char);
      if (cached) return cached;
      const card = (await batch)?.[char];
      if (card || stopped) return card ?? null;
      return loadKanjiDetail(char);
    }
    function drain() {
      if (stopped) return;
      if (ready.length && !frame) frame = requestAnimationFrame(flush);
      while (queue.length && pending < 2 && ready.length < 4) {
        const char = queue.shift()!;
        if (neighborDetails.get(char)) continue;
        pending++;
        loadCard(char).catch(() => null).then(data => {
          pending--;
          if (stopped) return;
          ready.push([char, data]);
          drain();
        });
      }
    }

    const initFrame = requestAnimationFrame(() => {
      if (stopped) return;
      if (typeof IntersectionObserver === 'undefined') {
        limit = list.length;
        queue.push(...list.map(item => item.k));
        drain();
        return;
      }
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (onPick && entry.target === grid.lastElementChild && limit < list.length) {
            limit += batchSize;
          }
          const char = (entry.target as HTMLElement).dataset.k;
          if (char) queue.push(char);
          observer?.unobserve(entry.target);
        }
        drain();
      }, { root: null, rootMargin: '120px 0px' });
      for (const card of Array.from(grid.children)) observer.observe(card);
    });
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(initFrame);
      observer?.disconnect();
      observer = undefined;
    };
  });
</script>

<div class="results-grid" bind:this={relGridEl}>
  {#each renderedItems as nb, i (nb.k)}
    {@const cached = !onPick && i < 14 ? getCachedKanjiDetail(nb.k) : null}
    {@const nbDetail = cached ?? neighborDetails.get(nb.k)}
    {@const nbChip = nbDetail?.chips.find((c) => c.id === componentId)}
    <svelte:element
      this={onPick ? 'button' : 'a'}
      type={onPick ? 'button' : undefined}
      href={onPick ? undefined : kanjiHref(nb.k)}
      use:observeCard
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
            {#if nbDetail.paths.every(d => d.startsWith('M'))}
              <path d={nbDetail.paths.join(' ')} />
            {:else}
              {#each nbDetail.paths as d}
                <path {d} />
              {/each}
            {/if}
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
