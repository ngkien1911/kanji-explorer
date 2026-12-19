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
    if (!active || reduce || !domeEl || !glowEl) return;

    // The same sin(0.8 * seconds) cycle runs independently of drawer work.
    const breathe = (el: HTMLElement, amplitude: number) => el.animate(
      Array.from({ length: 121 }, (_, i) => ({
        transform: 'scale(' + (1 + amplitude * Math.sin(2 * Math.PI * i / 120)) + ')',
      })),
      { duration: 2000 * Math.PI / 0.8, iterations: Infinity },
    );
    const dome = breathe(domeEl, 0.021);
    const glow = breathe(glowEl, 0.105);
    return () => {
      dome.cancel();
      glow.cancel();
    };
  });
</script>

<div class="horizon-bg" data-jlpt={allowLevel ? level : 0} aria-hidden="true">
  <div class="horizon-dome" bind:this={domeEl}></div>
  <div class="horizon-glow" bind:this={glowEl}></div>
  <div class="horizon-grain"></div>
</div>
