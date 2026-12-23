<script lang="ts">
  import { onDestroy, onMount } from 'svelte';

  let { level, motion = true, usePreferences = false }: {
    level: number;
    motion?: boolean;
    usePreferences?: boolean;
  } = $props();
  let allowLevel = $state(true);
  let allowMotion = $state(true);
  let domeEl: HTMLDivElement | undefined = $state();
  let glowEl: HTMLDivElement | undefined = $state();
  const effectiveLevel = $derived(allowLevel ? level : 0);
  let prevLevel = $state<number | null>(null);
  let settledLevel: number | null = null;
  let fadeTimer = 0;

  onMount(() => {
    if (!usePreferences) return;
    try {
      allowLevel = localStorage.getItem('ke_web_horizon_jlpt') !== '0';
      allowMotion = localStorage.getItem('ke_web_horizon_motion') !== '0';
    } catch {}
  });

  onDestroy(() => {
    if (fadeTimer) {
      clearTimeout(fadeTimer);
      fadeTimer = 0;
    }
  });

  // Crossfade palette layers using compositor opacity instead of @property gradient repaints.
  $effect(() => {
    const next = effectiveLevel;
    if (settledLevel === null) {
      settledLevel = next;
      return;
    }
    if (next === settledLevel) return;
    window.clearTimeout(fadeTimer);
    fadeTimer = 0;
    const reduce = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    if (reduce) {
      settledLevel = next;
      prevLevel = null;
      return;
    }
    prevLevel = settledLevel;
    settledLevel = next;
    fadeTimer = window.setTimeout(() => {
      prevLevel = null;
      fadeTimer = 0;
    }, 480);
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

<div class="horizon-bg" data-jlpt={effectiveLevel} aria-hidden="true">
  <div class="horizon-dome" bind:this={domeEl}>
    {#if prevLevel !== null}
      <div class="horizon-fill" data-jlpt={prevLevel}></div>
    {/if}
    {#key effectiveLevel}
      <div class="horizon-fill" class:fade={prevLevel !== null} data-jlpt={effectiveLevel}></div>
    {/key}
  </div>
  <div class="horizon-glow" bind:this={glowEl}>
    {#if prevLevel !== null}
      <div class="horizon-fill" data-jlpt={prevLevel}></div>
    {/if}
    {#key effectiveLevel}
      <div class="horizon-fill" class:fade={prevLevel !== null} data-jlpt={effectiveLevel}></div>
    {/key}
  </div>
  <div class="horizon-grain"></div>
</div>
