<script lang="ts">
  import { onDestroy } from 'svelte';
  import { matchStroke, sampleSvgPathD } from '@/lib/learn/strokes';
  import type { StrokeMatchResult, StrokePoint } from '@/lib/learn/types';

  interface Props {
    char: string;
    paths: string[];
    onComplete?: () => void;
    onSkip?: () => void;
  }

  let { char, paths, onComplete, onSkip }: Props = $props();

  let svgEl = $state<SVGSVGElement | null>(null);
  let strokeIndex = $state(0);
  let showGhost = $state(true);
  let hintActive = $state(false);
  let activePoints = $state<StrokePoint[]>([]);
  let missedPathD = $state('');
  let missedVisible = $state(false);
  let statusText = $state('');
  let statusTone = $state<'idle' | 'ok' | 'warn' | 'done'>('idle');
  let completeTimer = 0;
  let missTimer = 0;
  let hintTimer = 0;

  let activePointerId: number | null = null;
  let cachedInverseCtm: DOMMatrix | null = null;
  let activeIsTouch = false;

  const refStrokes = $derived(paths.map((d) => sampleSvgPathD(d, 24)));
  const totalStrokes = $derived(paths.length);
  const isComplete = $derived(totalStrokes > 0 && strokeIndex >= totalStrokes);
  const activePathD = $derived(toPathD(activePoints));
  const hintPathD = $derived(
    hintActive && strokeIndex < totalStrokes ? paths[strokeIndex] : '',
  );

  function toPathD(pts: StrokePoint[]): string {
    if (pts.length === 0) return '';
    if (pts.length === 1) {
      const p = pts[0];
      return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.1).toFixed(1)} ${p.y.toFixed(1)}`;
    }
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}`;
    }
    return d;
  }

  function clearTimers() {
    if (completeTimer) {
      window.clearTimeout(completeTimer);
      completeTimer = 0;
    }
    if (missTimer) {
      window.clearTimeout(missTimer);
      missTimer = 0;
    }
    if (hintTimer) {
      window.clearTimeout(hintTimer);
      hintTimer = 0;
    }
  }

  function resetPad() {
    clearTimers();
    activePointerId = null;
    cachedInverseCtm = null;
    strokeIndex = 0;
    activePoints = [];
    missedPathD = '';
    missedVisible = false;
    hintActive = false;
    if (totalStrokes > 0) {
      statusText = `Nét 0 / ${totalStrokes}`;
      statusTone = 'idle';
    } else {
      statusText = 'Chưa có dữ liệu thứ tự nét';
      statusTone = 'idle';
    }
  }

  // Reset cleanly whenever the target character or stroke list changes.
  let prevKey = '';
  $effect(() => {
    const key = `${char}:${paths.length}`;
    if (key !== prevKey) {
      prevKey = key;
      resetPad();
    }
  });

  onDestroy(() => {
    clearTimers();
  });

  function reasonMessage(reason: StrokeMatchResult['reason']): string {
    switch (reason) {
      case 'tap':
        return 'Nét quá ngắn';
      case 'start':
        return 'Chưa khớp điểm đầu';
      case 'end':
        return 'Chưa khớp điểm cuối';
      case 'direction':
        return 'Viết đúng chiều nét';
      case 'length':
        return 'Độ dài nét chưa khớp';
      case 'distance':
      default:
        return 'Chưa khớp nét — thử lại';
    }
  }

  function clientToSvg(clientX: number, clientY: number): StrokePoint | null {
    if (!svgEl) return null;
    if (cachedInverseCtm && typeof DOMPoint !== 'undefined') {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(cachedInverseCtm);
      return { x: pt.x, y: pt.y };
    }
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * 109,
      y: ((clientY - rect.top) / rect.height) * 109,
    };
  }

  function handlePointerDown(e: PointerEvent) {
    if (!svgEl || isComplete || totalStrokes === 0) return;
    // Ignore secondary mouse buttons and secondary fingers while drawing.
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerId !== null) return;

    activePointerId = e.pointerId;
    activeIsTouch = e.pointerType === 'touch';
    try {
      svgEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer ids.
    }
    try {
      const ctm = svgEl.getScreenCTM();
      cachedInverseCtm = ctm ? ctm.inverse() : null;
    } catch {
      cachedInverseCtm = null;
    }

    const pt = clientToSvg(e.clientX, e.clientY);
    if (!pt) return;
    missedVisible = false;
    activePoints = [pt];
  }

  function handlePointerMove(e: PointerEvent) {
    if (e.pointerId !== activePointerId) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    if (!pt) return;
    const last = activePoints[activePoints.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.65) return;
    activePoints = [...activePoints, pt];
  }

  function finishStroke(e: PointerEvent, cancelled: boolean) {
    if (e.pointerId !== activePointerId) return;
    if (svgEl) {
      try {
        if (svgEl.hasPointerCapture(e.pointerId)) {
          svgEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors.
      }
    }
    const drawn = activePoints;
    const isTouch = activeIsTouch;
    activePointerId = null;
    cachedInverseCtm = null;
    activePoints = [];

    if (cancelled || drawn.length === 0 || strokeIndex >= totalStrokes) return;

    const ref = refStrokes[strokeIndex];
    const result = matchStroke(drawn, ref, isTouch);
    if (result.ok) {
      hintActive = false;
      if (hintTimer) {
        window.clearTimeout(hintTimer);
        hintTimer = 0;
      }
      strokeIndex += 1;
      if (strokeIndex >= totalStrokes) {
        statusText = 'Hoàn thành!';
        statusTone = 'done';
        completeTimer = window.setTimeout(() => {
          completeTimer = 0;
          onComplete?.();
        }, 520);
      } else {
        statusText = `Nét ${strokeIndex} / ${totalStrokes}`;
        statusTone = 'ok';
      }
    } else {
      missedPathD = toPathD(drawn);
      missedVisible = true;
      if (missTimer) window.clearTimeout(missTimer);
      missTimer = window.setTimeout(() => {
        missedVisible = false;
        missTimer = 0;
      }, 260);
      statusText = reasonMessage(result.reason);
      statusTone = 'warn';
    }
  }

  function triggerHint() {
    if (isComplete || totalStrokes === 0) return;
    hintActive = false;
    if (hintTimer) window.clearTimeout(hintTimer);
    // Re-trigger animation cleanly without advancing strokeIndex.
    requestAnimationFrame(() => {
      hintActive = true;
      hintTimer = window.setTimeout(() => {
        hintActive = false;
        hintTimer = 0;
      }, 1500);
    });
  }
</script>

<div class="writing-pad" data-testid="writing-pad">
  <div class="pad-surface" data-no-pull="true" data-no-swipe="true">
    {#if totalStrokes > 0}
      <svg
        bind:this={svgEl}
        viewBox="0 0 109 109"
        width="248"
        height="248"
        role="img"
        aria-label={`Luyện viết chữ ${char}`}
        class="pad-svg"
        class:is-complete={isComplete}
        data-testid="writing-svg"
        onpointerdown={handlePointerDown}
        onpointermove={handlePointerMove}
        onpointerup={(e) => finishStroke(e, false)}
        onpointercancel={(e) => finishStroke(e, true)}
      >
        <!-- Subtle calligraphy guide grid -->
        <g class="guide-grid" aria-hidden="true">
          <line x1="54.5" y1="4" x2="54.5" y2="105" />
          <line x1="4" y1="54.5" x2="105" y2="54.5" />
          <line class="diag" x1="8" y1="8" x2="101" y2="101" />
          <line class="diag" x1="101" y1="8" x2="8" y2="101" />
        </g>

        <!-- Ghost strokes toggled via opacity only (zero DOM churn) -->
        <g class="ghost-layer" data-hidden={!showGhost} aria-hidden="true">
          {#each paths as d, idx (idx)}
            <path {d} />
          {/each}
        </g>

        <!-- Completed user-matched strokes -->
        <g class="done-layer" aria-hidden="true">
          {#each paths.slice(0, strokeIndex) as d, idx (idx)}
            <path {d} />
          {/each}
        </g>

        <!-- Optional single-stroke hint -->
        {#if hintPathD}
          <path
            class="hint-stroke"
            d={hintPathD}
            pathLength="100"
            aria-hidden="true"
          />
        {/if}

        <!-- Missed stroke fade-out -->
        <path
          class="missed-stroke"
          data-visible={missedVisible}
          d={missedPathD}
          aria-hidden="true"
        />

        <!-- Active stroke -->
        {#if activePathD}
          <path class="active-stroke" d={activePathD} aria-hidden="true" />
        {/if}
      </svg>
    {:else}
      <div class="pad-empty" role="img" aria-label={`Chưa có dữ liệu nét cho chữ ${char}`}>
        <span class="empty-glyph" lang="ja">{char}</span>
        <span class="empty-caption">Chưa có dữ liệu nét</span>
      </div>
    {/if}
  </div>

  <div class="pad-status" data-tone={statusTone} data-testid="writing-status" aria-live="polite">
    {statusText}
  </div>

  <div class="pad-controls">
    <button
      type="button"
      class="pad-btn"
      aria-pressed={showGhost}
      data-active={showGhost}
      data-testid="writing-ghost-btn"
      disabled={totalStrokes === 0}
      onclick={() => (showGhost = !showGhost)}
    >
      Bóng mờ
    </button>
    <button
      type="button"
      class="pad-btn"
      data-testid="writing-hint-btn"
      disabled={totalStrokes === 0 || isComplete}
      onclick={triggerHint}
    >
      Gợi ý 1 nét
    </button>
    <button
      type="button"
      class="pad-btn"
      data-testid="writing-reset-btn"
      disabled={totalStrokes === 0}
      onclick={resetPad}
    >
      Viết lại
    </button>
    {#if onSkip}
      <button
        type="button"
        class="pad-btn pad-btn-skip"
        data-testid="writing-skip-btn"
        onclick={onSkip}
      >
        Bỏ qua
      </button>
    {/if}
  </div>
</div>

<style>
  .writing-pad {
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 100%;
  }

  .pad-surface {
    position: relative;
    width: min(100%, 248px);
    aspect-ratio: 1;
    border-radius: 16px;
    background: var(--surface, #fbfdfe);
    box-shadow:
      inset 0 0 0 1px rgba(15, 23, 29, 0.1),
      0 8px 20px -14px rgba(22, 48, 66, 0.28);
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .pad-svg {
    display: block;
    width: 100%;
    height: 100%;
    cursor: crosshair;
    touch-action: none;
  }

  .pad-svg.is-complete {
    cursor: default;
  }

  .guide-grid line {
    stroke: rgba(15, 23, 29, 0.1);
    stroke-width: 0.7;
    stroke-dasharray: 2.5 2.5;
  }

  .guide-grid .diag {
    stroke: rgba(15, 23, 29, 0.045);
    stroke-dasharray: 2 3.5;
  }

  .ghost-layer {
    opacity: 1;
    transition: opacity 180ms var(--ease-out);
  }

  .ghost-layer[data-hidden='true'] {
    opacity: 0;
  }

  .ghost-layer path {
    fill: none;
    stroke: rgba(15, 23, 29, 0.13);
    stroke-width: 4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .done-layer path {
    fill: none;
    stroke: var(--ink, #0f171d);
    stroke-width: 4.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .active-stroke {
    fill: none;
    stroke: var(--accent, #116ca9);
    stroke-width: 4.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .missed-stroke {
    fill: none;
    stroke: rgba(204, 68, 42, 0.72);
    stroke-width: 4.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0;
    transition: opacity 160ms var(--ease-out);
    pointer-events: none;
  }

  .missed-stroke[data-visible='true'] {
    opacity: 1;
  }

  .hint-stroke {
    fill: none;
    stroke: var(--accent, #116ca9);
    stroke-width: 4.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 100;
    stroke-dashoffset: 100;
    opacity: 0.9;
    pointer-events: none;
    animation: drawHint 760ms var(--ease-out) forwards;
  }

  @keyframes drawHint {
    to {
      stroke-dashoffset: 0;
    }
  }

  @keyframes fadeHint {
    from {
      opacity: 0;
    }
    to {
      opacity: 0.92;
    }
  }

  .pad-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    height: 100%;
    padding: 16px;
    text-align: center;
  }

  .empty-glyph {
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 92px;
    line-height: 1;
    color: rgba(15, 23, 29, 0.18);
  }

  .empty-caption {
    font-size: 12px;
    color: var(--muted, #516370);
  }

  .pad-status {
    height: 22px;
    line-height: 22px;
    font-size: 12.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--muted, #516370);
    text-align: center;
    white-space: nowrap;
  }

  .pad-status[data-tone='ok'] {
    color: var(--teal, #21545c);
  }

  .pad-status[data-tone='warn'] {
    color: #b4432a;
  }

  .pad-status[data-tone='done'] {
    color: #2f7d22;
    font-weight: 600;
  }

  .pad-controls {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
  }

  .pad-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 30px;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid rgba(15, 23, 29, 0.12);
    background: rgba(255, 255, 255, 0.72);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition:
      transform 160ms var(--ease-out),
      background-color 160ms ease,
      border-color 160ms ease,
      color 160ms ease;
  }

  .pad-btn:active:not(:disabled) {
    transform: scale(0.97);
  }

  .pad-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .pad-btn[data-active='true'] {
    background: rgba(17, 108, 169, 0.11);
    border-color: rgba(17, 108, 169, 0.32);
    color: var(--accent, #116ca9);
  }

  .pad-btn-skip {
    color: var(--muted, #516370);
  }

  @media (hover: hover) and (pointer: fine) {
    .pad-btn:hover:not(:disabled) {
      border-color: rgba(15, 23, 29, 0.24);
      background: rgba(255, 255, 255, 0.96);
    }

    .pad-btn[data-active='true']:hover:not(:disabled) {
      background: rgba(17, 108, 169, 0.16);
      border-color: rgba(17, 108, 169, 0.42);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .hint-stroke {
      stroke-dashoffset: 0;
      animation-name: fadeHint;
      animation-duration: 240ms;
    }

    .pad-btn:active:not(:disabled) {
      transform: none;
    }
  }
</style>
