<script lang="ts">
  import type { ComponentChip } from '@/lib/types';

  interface Props {
    char: string;
    paths: string[];
    highlight?: ComponentChip | null;
    interactive?: boolean;
    compact?: boolean;
    onStrokeHover?: (strokeNum: number | null) => void;
    onStrokeClick?: (strokeNum: number) => void;
  }

  let {
    char,
    paths = [],
    highlight = null,
    interactive = false,
    compact = false,
    onStrokeHover,
    onStrokeClick,
  }: Props = $props();

  let svgEl: SVGSVGElement | undefined = $state();
  let playing = $state(false);
  let counter = $state('');
  let animTimers: number[] = [];

  function stopAnim() {
    for (const id of animTimers) window.clearTimeout(id);
    animTimers = [];
    if (svgEl) {
      svgEl.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    }
    playing = false;
    counter = '';
  }

  $effect(() => {
    void char;
    stopAnim();
    return () => stopAnim();
  });

  function playStrokes() {
    if (!svgEl || !paths.length) return;
    stopAnim();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;

    playing = true;
    const basePaths = svgEl.querySelectorAll<SVGPathElement>('.base path');
    const hlGroup = svgEl.querySelector<SVGGElement>('.highlight');
    const total = basePaths.length;

    basePaths.forEach((p, i) => {
      p.animate(
        [
          { strokeDasharray: '1', strokeDashoffset: '1' },
          { strokeDasharray: '1', strokeDashoffset: '0' },
        ],
        { duration: 310, delay: i * 320, fill: 'backwards' },
      );
      const t = window.setTimeout(() => {
        counter = `${i + 1} / ${total}`;
      }, i * 320);
      animTimers.push(t);
    });

    const totalMs = total * 320 + 60;
    if (hlGroup) {
      hlGroup.animate([{ opacity: 0 }, { opacity: 0 }], { duration: Math.max(0, totalMs - 80) });
    }
    const endTimer = window.setTimeout(() => {
      playing = false;
      counter = '';
    }, totalMs);
    animTimers.push(endTimer);
  }

  function strokeMarks(chip: ComponentChip | null) {
    if (!chip) return [];
    const full = chip.ids.map((n) => ({ n, start: 0, end: 1 }));
    const segs = (chip.segments || []).map(([n, start, end]) => ({ n, start, end }));
    return [...full, ...segs];
  }
</script>

<div class="paper" class:compact>
  <svg
    bind:this={svgEl}
    viewBox="0 0 109 109"
    role="img"
    aria-label={`Thứ tự nét viết chữ ${char}`}
    fill="none"
    stroke-width="4.3"
    stroke-linecap="round"
    stroke-linejoin="round"
    onpointerleave={() => interactive && onStrokeHover?.(null)}
  >
    <g class="base" stroke={highlight ? '#394d5b' : '#758692'}>
      {#each paths as d, idx}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <path
          pathLength="1"
          {d}
          style={interactive ? 'cursor:pointer' : undefined}
          onpointerenter={() => interactive && onStrokeHover?.(idx + 1)}
          onclick={() => interactive && onStrokeClick?.(idx + 1)}
        />
      {/each}
    </g>
    {#if highlight}
      <g class="highlight" pointer-events="none" stroke="#116ca9">
        {#each strokeMarks(highlight) as m}
          {#if paths[m.n - 1]}
            <path
              data-n={m.n}
              pathLength="1"
              d={paths[m.n - 1]}
              stroke-dasharray={m.start || m.end !== 1 ? `${m.end - m.start} 2` : undefined}
              stroke-dashoffset={m.start || m.end !== 1 ? `${-m.start}` : undefined}
            />
          {/if}
        {/each}
      </g>
    {/if}
  </svg>

  {#if !compact}
    {#if counter}
      <span class="stroke-counter" aria-live="off">{counter}</span>
    {/if}
    <button
      type="button"
      class="play-icon-btn"
      class:playing
      onclick={playStrokes}
      aria-label="Xem thứ tự nét viết"
      title="Xem thứ tự nét viết"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
        <path d="M20.409 9.353a2.998 2.998 0 0 1 0 5.294L7.597 21.614C5.534 22.737 3 21.277 3 18.968V5.033c0-2.31 2.534-3.769 4.597-2.648z" />
      </svg>
    </button>
  {/if}
</div>
