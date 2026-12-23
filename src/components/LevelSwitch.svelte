<script lang="ts" generics="T extends string | number">
  type Option = { value: T; label: string; fullLabel?: string; color?: string };
  let { label, options, value, onchange, inset = false }: {
    label: string;
    options: readonly Option[];
    value: T;
    onchange: (value: T) => void;
    inset?: boolean;
  } = $props();

  let preview = $state<number | null>(null);
  const selected = $derived(options.findIndex(option => option.value === value));
  const index = $derived(preview ?? selected);
</script>

<div class="level-switch" class:inset class:dense={options.length > 6}
  style:--index={index} style:--count={options.length}>
  <input
    type="range"
    min="0"
    max={options.length - 1}
    step="1"
    value={index}
    aria-label={label}
    aria-valuetext={options[index]?.fullLabel ?? options[index]?.label}
    oninput={(event) => {
      const next = event.currentTarget.valueAsNumber;
      preview = next === selected ? null : next;
    }}
    onchange={(event) => {
      preview = null;
      onchange(options[event.currentTarget.valueAsNumber].value);
    }}
    onpointercancel={() => preview = null}
  />
  {#each options as option, i}
    <span aria-hidden="true" class:active={i === index}>
      {#if option.color}<i style:background={option.color}></i>{/if}
      {inset ? option.fullLabel ?? option.label : option.label}
    </span>
  {/each}
</div>

<style>
  .level-switch {
    position: relative;
    container-type: inline-size;
    display: grid;
    grid-template-columns: repeat(var(--count), minmax(0, 1fr));
    width: min(100%, calc(6px + var(--count) * 60px));
    padding: 3px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.78);
    box-shadow: inset 0 0 0 1px var(--rule), 0 2px 5px rgba(16, 42, 57, 0.06);
    user-select: none;
  }

  .inset {
    width: 100%;
    border-radius: 12px;
    background: rgba(220, 229, 234, 0.69);
    box-shadow: inset 0 1px 3px rgba(25, 41, 52, 0.08);
  }

  .level-switch::before {
    content: "";
    position: absolute;
    inset: 3px auto 3px 3px;
    width: calc((100% - 6px) / var(--count));
    transform: translateX(calc(var(--index) * 100%));
    background: var(--ink);
    border-radius: inherit;
    box-shadow: 0 2px 6px rgba(15, 23, 29, 0.22);
  }

  .inset::before { border-radius: 9px; }

  input {
    position: absolute;
    inset: 0 3px;
    z-index: 1;
    margin: 0;
    width: calc(100% - 6px);
    height: 100%;
    appearance: none;
    opacity: 0;
    cursor: pointer;
    touch-action: pan-y;
  }

  /* Align the native range endpoints with the first and last label centers. */
  input::-webkit-slider-thumb {
    appearance: none;
    width: calc(100% / var(--count));
    height: 100%;
  }

  input::-moz-range-thumb {
    width: calc(100% / var(--count));
    height: 100%;
    border: none;
  }

  .level-switch:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  span {
    position: relative;
    min-height: 30px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    text-align: center;
    font: 650 12.5px/1.15 var(--ui);
    color: #2f4350;
  }

  .inset span { min-height: 36px; }
  .dense span { font-size: 12px; }
  span.active { color: white; }
  i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }
  .active i { box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.85); }

  @container (max-width: 420px) {
    .dense span { min-height: 36px; font-size: 11px; }
  }
  @container (max-width: 320px) {
    span { font-size: 11.5px; gap: 3px; }
    .dense span { font-size: 10px; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .level-switch::before { transition: transform 180ms cubic-bezier(.2, .8, .3, 1); }
    span { transition: color 120ms ease; }
  }
</style>
