<script module lang="ts">
  // Geometry depends only on the dictionary entry, even across drawer mounts.
  const chipBoxCache = new Map<string, { vb: string; sw: number }>();
</script>

<script lang="ts">
  import type { ComponentChip, KanjiDetail } from '@/lib/types';
  import { componentStrokePaths } from '@/lib/componentStrokes';

  let { char, detail, paused, partIdx = $bindable(), hoverChip = $bindable() }: {
    char: string;
    detail: KanjiDetail;
    paused: boolean;
    partIdx: number;
    hoverChip: ComponentChip | null;
  } = $props();
  let chipsEl = $state<HTMLDivElement>();

  // Compute tight bounding-box viewBox on component chip SVGs (exact v43 formula)
  $effect(() => {
    const k = char;
    const det = detail;
    const container = chipsEl;
    if (!det || !container || paused) return;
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
</script>

<div class="chips" bind:this={chipsEl} aria-label="Thành phần cấu tạo">
  {#each detail.chips as chip, i}
    {@const cachedBox = chipBoxCache.get(`${char}:${i}`)}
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
