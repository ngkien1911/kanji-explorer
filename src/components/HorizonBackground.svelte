<script lang="ts">
  import { onMount } from 'svelte';

  let { level, motion = true, usePreferences = false }: {
    level: number;
    motion?: boolean;
    usePreferences?: boolean;
  } = $props();
  let allowLevel = $state(true);
  let allowMotion = $state(true);
  let domeEl: HTMLDivElement | undefined = $state();
  let glowEl: HTMLDivElement | undefined = $state();

  onMount(() => {
    if (!usePreferences) return;
    try {
      allowLevel = localStorage.getItem('ke_web_horizon_jlpt') !== '0';
      allowMotion = localStorage.getItem('ke_web_horizon_motion') !== '0';
    } catch {}
  });

  // Ambient Horizon Glow GPU transform loop
  $effect(() => {
    const active = motion && allowMotion;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!active || reduce) {
      if (domeEl) domeEl.style.transform = '';
      if (glowEl) glowEl.style.transform = '';
      return;
    }
    let raf = 0;
    let last = 0;
    let elapsed = 0;
    const tick = (now: number) => {
      if (last) elapsed += Math.min(0.1, (now - last) / 1000);
      last = now;
      const w = Math.sin(elapsed * 0.8);
      if (domeEl) domeEl.style.transform = `scale(${1 + w * 0.021})`;
      if (glowEl) glowEl.style.transform = `scale(${1 + w * 0.105})`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="horizon-bg" data-jlpt={allowLevel ? level : 0} aria-hidden="true">
  <div class="horizon-dome" bind:this={domeEl}></div>
  <div class="horizon-glow" bind:this={glowEl}></div>
  <div class="horizon-grain"></div>
</div>
