<script lang="ts">
  import gsap from 'gsap';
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
  let strokeTl: gsap.core.Timeline | null = null;
  let reduceFlashTimer = 0;

  function stopAnim() {
    window.clearTimeout(reduceFlashTimer);
    reduceFlashTimer = 0;
    if (strokeTl) {
      strokeTl.kill();
      strokeTl = null;
    }
    if (svgEl) {
      const hlGroup = svgEl.querySelector<SVGGElement>('.highlight');
      if (hlGroup) hlGroup.style.opacity = '';
      svgEl.querySelectorAll<SVGPathElement>('.base path').forEach((p) => {
        p.style.strokeDasharray = '';
        p.style.strokeDashoffset = '';
      });
    }
    playing = false;
    counter = '';
  }

  $effect(() => {
    void char;
    void highlight?.id;
    stopAnim();
    return () => stopAnim();
  });

  function playStrokes() {
    if (!svgEl || !paths.length) return;
    stopAnim();
    const basePaths = [...svgEl.querySelectorAll<SVGPathElement>('.base path')];
    const total = basePaths.length;
    if (!total) return;

    const reduce = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    if (reduce) {
      counter = `${total} nét`;
      reduceFlashTimer = window.setTimeout(() => {
        counter = '';
      }, 950);
      return;
    }

    const hlGroup = svgEl.querySelector<SVGGElement>('.highlight');
    playing = true;
    counter = `Nét 1 / ${total}`;
    if (hlGroup) gsap.set(hlGroup, { opacity: 0 });

    strokeTl = gsap.timeline({
      onComplete: () => {
        if (hlGroup) gsap.to(hlGroup, { opacity: 1, duration: 0.2, clearProps: 'opacity' });
        basePaths.forEach((p) => {
          p.style.strokeDasharray = '';
          p.style.strokeDashoffset = '';
        });
        playing = false;
        counter = '';
        strokeTl = null;
      },
    });

    basePaths.forEach((p, i) => {
      p.style.strokeDasharray = '1';
      p.style.strokeDashoffset = '1';
      strokeTl!.to(
        p,
        {
          strokeDashoffset: 0,
          duration: 0.28,
          ease: 'power2.inOut',
          onStart: () => {
            counter = `Nét ${i + 1} / ${total}`;
          },
        },
        i * 0.31,
      );
    });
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
    {#if interactive}
      <text class="stroke-fallback" class:hidden={paths.length > 0} x="54.5" y="88" text-anchor="middle" fill="#758692" aria-hidden="true">{char}</text>
    {/if}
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
    <span class="stroke-counter" class:show={Boolean(counter)} aria-live="off">{counter}</span>
    <button
      type="button"
      class="play-icon-btn"
      class:playing
      disabled={!paths.length}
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
