<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { ComponentMeta, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import type { PhoneticFamily, SimilarPayload } from '@/lib/learn/types';
  import { JLPT_COLORS, cleanReadings, kanjiHref, readingLabel } from '@/lib/format';
  import { kataToHira, normVi, romajiToHiragana } from '@/lib/search';
  import { getCachedKanjiDetail, loadKanjiDetail } from '@/lib/dataClient';
  import {
    computeStrokeDiffChips,
    getFamiliesForChar,
    getLookalikesForChar,
  } from '@/lib/learn/data';
  import { learnProgress } from '@/lib/learn/progress.svelte';
  import { speakJapanese } from '@/lib/speech';
  import StrokePlayer from '../StrokePlayer.svelte';

  interface Props {
    allKanji: KanjiIndexItem[];
    byChar: Map<string, KanjiIndexItem>;
    compMeta: ComponentMeta | null;
    families: PhoneticFamily[];
    familiesLoading?: boolean;
    similar: SimilarPayload | null;
    similarLoading?: boolean;
    initialFamilyId?: string | null;
    initialChar?: string | null;
    initialVsChar?: string | null;
    onParamsChange?: (params: { family?: string; k?: string; vs?: string }) => void;
  }

  let {
    allKanji,
    byChar,
    compMeta,
    families,
    familiesLoading = false,
    similar,
    similarLoading = false,
    initialFamilyId = null,
    initialChar = null,
    initialVsChar = null,
    onParamsChange,
  }: Props = $props();

  let searchQuery = $state('');
  let selectedFamilyId = $state<string | null>(null);
  let charA = $state<string | null>(null);
  let charB = $state<string | null>(null);

  let detailA = $state.raw<KanjiDetail | null>(null);
  let detailB = $state.raw<KanjiDetail | null>(null);
  let loadingA = $state(false);
  let loadingB = $state(false);
  let reqA = 0;
  let reqB = 0;

  let speakingKey = $state<string | null>(null);
  let cancelSpeech: (() => void) | null = null;
  let lastAppliedKey = '';

  function safeGlyph(id: string): string | null {
    return compMeta?.labels[id]?.[0] || null;
  }

  function safeImage(id: string): string | null {
    return compMeta?.images[id] || null;
  }

  function matchesDominantOn(item: KanjiIndexItem | undefined, onReading: string): boolean {
    if (!item) return false;
    return cleanReadings(item.o).includes(onReading);
  }

  function pickTopLookalike(ch: string, fallbackMembers: string[] = []): string | null {
    const looks = getLookalikesForChar(ch, similar).filter((c) => c !== ch && byChar.has(c));
    if (looks.length) return looks[0];
    const sibling = fallbackMembers.find((c) => c !== ch && byChar.has(c));
    if (sibling) return sibling;
    return allKanji.find((item) => item.k !== ch)?.k ?? null;
  }

  // Filter 78 phonetic families by Kanji char, On reading (Katakana/Hiragana/Romaji), or Hán Việt.
  const filteredFamilies = $derived.by(() => {
    const raw = searchQuery.trim();
    if (!raw) return families;
    const lower = raw.toLowerCase().normalize('NFC');
    const norm = normVi(lower);
    const hira = kataToHira(lower.replace(/[\s・.-]+/g, ''));
    const romaHira = romajiToHiragana(lower);
    return families.filter((f) => {
      if (f.members.some((m) => raw.includes(m))) return true;
      const glyph = safeGlyph(f.id);
      if (glyph && raw.includes(glyph)) return true;
      const famHira = kataToHira(f.on);
      if (hira && (famHira.includes(hira) || f.on.includes(raw))) return true;
      if (romaHira && famHira.startsWith(romaHira)) return true;
      if (norm) {
        for (const m of f.members) {
          const item = byChar.get(m);
          if (!item) continue;
          if (normVi(item.h).includes(norm)) return true;
          if (item.alt.some((a) => normVi(a).includes(norm))) return true;
          if (item.vi.some((v) => normVi(v).includes(norm))) return true;
        }
      }
      return false;
    });
  });

  const selectedFamily = $derived.by(() => {
    if (!families.length) return null;
    if (selectedFamilyId) {
      const found = families.find((f) => f.id === selectedFamilyId);
      if (found) return found;
    }
    return families[0];
  });

  const itemA = $derived(charA ? byChar.get(charA) ?? null : null);
  const itemB = $derived(charB ? byChar.get(charB) ?? null : null);

  const lookalikesA = $derived.by(() => {
    if (!charA) return [];
    return getLookalikesForChar(charA, similar)
      .filter((c) => c !== charA && byChar.has(c));
  });

  const familyAlternatives = $derived.by(() => {
    if (!selectedFamily || !charA) return [];
    const seen = new Set([charA, ...lookalikesA]);
    return selectedFamily.members.filter((m) => !seen.has(m) && byChar.has(m));
  });

  const unseenInFamily = $derived.by(() => {
    if (!selectedFamily) return 0;
    let count = 0;
    for (const m of selectedFamily.members) {
      if (byChar.has(m) && learnProgress.getStatus(m) === 'unseen') count++;
    }
    return count;
  });

  const strokeDiff = $derived.by(() => {
    if (!charA || !charB || !detailA || !detailB) {
      return { diffA: null, diffB: null, sharedLabels: [] as string[] };
    }
    return computeStrokeDiffChips(charA, detailA, charB, detailB, similar?.overrides);
  });

  const visibleSharedLabels = $derived(
    strokeDiff.sharedLabels.filter((label) => /[^\x00-\x7F]/.test(label)),
  );

  // Sync initial selection from deep-link props once data is ready.
  $effect(() => {
    if (!families.length && !initialChar) return;
    const key = `${initialFamilyId ?? ''}|${initialChar ?? ''}|${initialVsChar ?? ''}|${families.length > 0 ? 1 : 0}|${similar ? 1 : 0}`;
    if (key === lastAppliedKey) return;

    const alreadyHasSelection = Boolean(selectedFamilyId && charA && charB);
    const hasExplicitParams = Boolean(initialFamilyId || initialChar || initialVsChar);

    if (alreadyHasSelection && !hasExplicitParams) {
      lastAppliedKey = key;
      return;
    }

    lastAppliedKey = key;

    let nextFam: PhoneticFamily | null = null;
    if (initialFamilyId) {
      nextFam = families.find((f) => f.id === initialFamilyId) ?? null;
    }
    if (!nextFam && initialChar) {
      nextFam = getFamiliesForChar(initialChar, families)[0] ?? null;
    }
    if (!nextFam && families.length) {
      nextFam = families[0];
    }

    selectedFamilyId = nextFam?.id ?? null;

    const nextA =
      (initialChar && byChar.has(initialChar) ? initialChar : null)
      ?? nextFam?.members.find((m) => byChar.has(m))
      ?? allKanji[0]?.k
      ?? null;

    const nextB =
      (initialVsChar && byChar.has(initialVsChar) && initialVsChar !== nextA ? initialVsChar : null)
      ?? (nextA ? pickTopLookalike(nextA, nextFam?.members ?? []) : null);

    charA = nextA;
    charB = nextB;
  });

  // Load KanjiVG details for charA
  $effect(() => {
    const ch = charA;
    const id = ++reqA;
    if (!ch) {
      detailA = null;
      loadingA = false;
      return;
    }
    const cached = getCachedKanjiDetail(ch);
    detailA = cached;
    loadingA = !cached;
    if (!cached) {
      loadKanjiDetail(ch)
        .catch(() => null)
        .then((det) => {
          if (id !== reqA) return;
          detailA = det;
          loadingA = false;
        });
    }
  });

  // Load KanjiVG details for charB
  $effect(() => {
    const ch = charB;
    const id = ++reqB;
    if (!ch) {
      detailB = null;
      loadingB = false;
      return;
    }
    const cached = getCachedKanjiDetail(ch);
    detailB = cached;
    loadingB = !cached;
    if (!cached) {
      loadKanjiDetail(ch)
        .catch(() => null)
        .then((det) => {
          if (id !== reqB) return;
          detailB = det;
          loadingB = false;
        });
    }
  });

  onDestroy(() => {
    cancelSpeech?.();
    cancelSpeech = null;
  });

  function speakJa(text: string, key: string) {
    if (!text) return;
    speakingKey = key;
    cancelSpeech = speakJapanese(text, () => {
      if (speakingKey === key) speakingKey = null;
    });
  }

  function emitParams(famId: string | null, a: string | null, b: string | null) {
    onParamsChange?.({
      family: famId ?? undefined,
      k: a ?? undefined,
      vs: b ?? undefined,
    });
  }

  function selectFamily(f: PhoneticFamily) {
    selectedFamilyId = f.id;
    const first = f.members.find((m) => byChar.has(m)) ?? charA;
    if (first) {
      charA = first;
      charB = pickTopLookalike(first, f.members);
    }
    emitParams(f.id, charA, charB);
  }

  function selectMember(ch: string) {
    charA = ch;
    charB = pickTopLookalike(ch, selectedFamily?.members ?? []);
    emitParams(selectedFamily?.id ?? null, charA, charB);
  }

  function selectCompareB(ch: string) {
    if (ch === charA) return;
    charB = ch;
    emitParams(selectedFamily?.id ?? null, charA, charB);
  }

  function swapPair() {
    if (!charA || !charB) return;
    const prevA = charA;
    charA = charB;
    charB = prevA;
    emitParams(selectedFamily?.id ?? null, charA, charB);
  }

  function enrollSelectedFamily() {
    if (!selectedFamily) return;
    const valid = selectedFamily.members.filter((m) => byChar.has(m));
    learnProgress.enrollMany(valid);
  }
</script>

<div class="net-layout">
  <aside class="net-sidebar learn-card" aria-label="Danh sách họ âm On">
    <div class="net-side-head">
      <div class="net-side-title-row">
        <h2>Họ âm On</h2>
        <span class="net-count tabular-num">{filteredFamilies.length}/{families.length || 78}</span>
      </div>
      <label class="net-search">
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          type="search"
          bind:value={searchQuery}
          placeholder="Lọc chữ, âm On, Hán Việt…"
          aria-label="Lọc họ âm On"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
    </div>

    <div class="net-list learn-scroll" data-no-swipe data-no-pull>
      {#if familiesLoading && !families.length}
        {#each Array(10) as _}
          <div class="net-fam-skeleton" aria-hidden="true"></div>
        {/each}
      {:else if !filteredFamilies.length}
        <p class="net-empty-list">Không tìm thấy họ âm On khớp “{searchQuery}”.</p>
      {:else}
        {#each filteredFamilies as fam (fam.id)}
          {@const glyph = safeGlyph(fam.id)}
          {@const imgSrc = safeImage(fam.id)}
          {@const active = selectedFamily?.id === fam.id}
          <button
            type="button"
            class="net-fam-row"
            class:active
            aria-current={active ? 'true' : undefined}
            onclick={() => selectFamily(fam)}
          >
            <span class="net-fam-sym" aria-hidden="true">
              {#if glyph}
                <span class="fam-glyph" lang="ja">{glyph}</span>
              {:else if imgSrc}
                <img class="symbol-img" width="18" height="18" src={imgSrc} alt="" />
              {:else}
                <span class="fam-glyph" lang="ja">{fam.members[0] ?? '·'}</span>
              {/if}
            </span>
            <span class="net-fam-body">
              <strong lang="ja">{fam.on}</strong>
              <small lang="ja">{fam.members.slice(0, 6).join('')}</small>
            </span>
            <span class="net-fam-ratio tabular-num">{fam.matchCount}/{fam.totalCount}</span>
          </button>
        {/each}
      {/if}
    </div>
  </aside>

  <div class="net-workspace">
    <!-- Section A: Selected Phonetic Family -->
    <section class="learn-card net-family-card" aria-label="Chi tiết họ âm On">
      {#if selectedFamily}
        {@const glyph = safeGlyph(selectedFamily.id)}
        {@const imgSrc = safeImage(selectedFamily.id)}
        {@const allEnrolled = unseenInFamily === 0}
        <div class="net-family-head">
          <div class="net-family-id">
            <span class="net-family-badge" aria-hidden="true">
              {#if glyph}
                <span lang="ja">{glyph}</span>
              {:else if imgSrc}
                <img class="symbol-img" width="24" height="24" src={imgSrc} alt="" />
              {:else}
                <span lang="ja">{selectedFamily.members[0] ?? '·'}</span>
              {/if}
            </span>
            <div class="net-family-meta">
              <div class="net-family-title-line">
                <h2>Họ âm On</h2>
                <button
                  type="button"
                  class="reading-pill on net-on-speak"
                  class:speaking={speakingKey === `fam:${selectedFamily.id}`}
                  lang="ja"
                  onclick={() => speakJa(selectedFamily.on, `fam:${selectedFamily.id}`)}
                  title={`Nghe phát âm ${selectedFamily.on}`}
                >
                  {selectedFamily.on}
                  <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7" />
                  </svg>
                </button>
              </div>
              <p class="net-family-desc tabular-num">
                <strong>{selectedFamily.matchCount}/{selectedFamily.totalCount}</strong> chữ dùng âm On <b lang="ja">{selectedFamily.on}</b>
                {#if selectedFamily.totalCount > selectedFamily.matchCount}
                  · {selectedFamily.totalCount - selectedFamily.matchCount} ngoại lệ
                {/if}
              </p>
            </div>
          </div>

          <button
            type="button"
            class="primary-btn widest-btn net-enroll-btn"
            disabled={allEnrolled}
            onclick={enrollSelectedFamily}
          >
            <span class="widest-label" data-hidden={allEnrolled ? '' : undefined} aria-hidden={allEnrolled ? 'true' : undefined}>+ Học cả họ này</span>
            <span class="widest-label" data-hidden={!allEnrolled ? '' : undefined} aria-hidden={!allEnrolled ? 'true' : undefined}>Đã thêm cả họ</span>
          </button>
        </div>

        <div class="net-member-grid" role="group" aria-label="Các chữ trong họ âm On">
          {#each selectedFamily.members as ch (ch)}
            {@const item = byChar.get(ch)}
            {#if item}
              {@const isRegular = matchesDominantOn(item, selectedFamily.on)}
              {@const status = learnProgress.getStatus(ch)}
              <button
                type="button"
                class="net-member-tile"
                class:active={charA === ch}
                class:exception={!isRegular}
                aria-pressed={charA === ch}
                style={`--c:${JLPT_COLORS[item.l]}`}
                onclick={() => selectMember(ch)}
              >
                {#if status !== 'unseen'}
                  <i class="study-dot" data-status={status} aria-hidden="true"></i>
                {/if}
                <b lang="ja">{item.k}</b>
                <span class="net-member-han">{readingLabel(item)}</span>
                {#if !isRegular}
                  <em class="net-exception-pill">Ngoại lệ</em>
                {:else}
                  <em class="net-on-tag" lang="ja">{selectedFamily.on}</em>
                {/if}
              </button>
            {/if}
          {/each}
        </div>
      {:else}
        <p class="net-empty-list">Đang tải danh sách họ âm On…</p>
      {/if}
    </section>

    <!-- Section B: 2-Up KanjiVG Stroke-Diff Comparison Stage -->
    <section class="learn-card net-diff-card" aria-label="Phòng so sánh chữ dễ nhầm">
      <div class="net-diff-head">
        <div>
          <h2>Phòng so sánh chữ dễ nhầm</h2>
          <p class="net-diff-sub">
            Đối chiếu trực tiếp nét chung và phần khác biệt giữa hai chữ Kanji.
          </p>
        </div>
        <button
          type="button"
          class="secondary-btn net-swap-btn"
          disabled={!charA || !charB}
          onclick={swapPair}
          title="Đổi vị trí hai chữ"
        >
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m17 2 4 4-4 4M3 6h18M7 22l-4-4 4-4M21 18H3" />
          </svg>
          <span>Đổi A ↔ B</span>
        </button>
      </div>

      {#if charA}
        <div class="net-lookalike-bar" data-no-swipe data-no-pull>
          <span class="net-bar-label">So với <b lang="ja">{charA}</b>:</span>
          {#if similarLoading && !similar}
            <span class="net-bar-note">Đang nạp gợi ý…</span>
          {:else}
            {#each lookalikesA as ch (ch)}
              {@const candidate = byChar.get(ch)}
              <button
                type="button"
                class="net-vs-chip"
                class:active={charB === ch}
                aria-pressed={charB === ch}
                onclick={() => selectCompareB(ch)}
              >
                <b lang="ja">{ch}</b>
                {#if candidate}
                  <span>{readingLabel(candidate)}</span>
                {/if}
              </button>
            {/each}
            {#if familyAlternatives.length}
              {#if lookalikesA.length}
                <span class="net-bar-divider" aria-hidden="true">·</span>
              {/if}
              <span class="net-bar-label muted">Cùng họ:</span>
              {#each familyAlternatives.slice(0, 8) as ch (ch)}
                {@const candidate = byChar.get(ch)}
                <button
                  type="button"
                  class="net-vs-chip subtle"
                  class:active={charB === ch}
                  aria-pressed={charB === ch}
                  onclick={() => selectCompareB(ch)}
                >
                  <b lang="ja">{ch}</b>
                  {#if candidate}
                    <span>{readingLabel(candidate)}</span>
                  {/if}
                </button>
              {/each}
            {/if}
            {#if !lookalikesA.length && !familyAlternatives.length}
              <span class="net-bar-note">Chọn một chữ khác trong họ để so sánh.</span>
            {/if}
          {/if}
        </div>
      {/if}

      <div class="net-stage">
        <!-- Left Card (charA — blue diff) -->
        {#if itemA}
          {@const statusA = learnProgress.getStatus(itemA.k)}
          <article class="net-compare-card diff-left" aria-label={`Chữ trái ${itemA.k}`}>
            <div class="net-stroke-wrap" aria-busy={loadingA}>
              <StrokePlayer
                char={itemA.k}
                paths={detailA?.paths ?? []}
                highlight={strokeDiff.diffA}
              />
            </div>

            <div class="net-card-body">
              <div class="net-card-title">
                <strong class="net-kanji-big" lang="ja">{itemA.k}</strong>
                <div class="net-card-ident">
                  <h3>{readingLabel(itemA)}</h3>
                  <p>{itemA.vi[0] ?? itemA.en[0] ?? 'Chưa có nghĩa'}</p>
                </div>
                <span class="net-jlpt-tag" style={`--c:${JLPT_COLORS[itemA.l]}`}>N{itemA.l}</span>
              </div>

              <div class="net-readings">
                {#each cleanReadings(itemA.o).slice(0, 4) as r}
                  <button
                    type="button"
                    class="reading-pill on"
                    class:speaking={speakingKey === `a-on:${r}`}
                    lang="ja"
                    onclick={() => speakJa(r, `a-on:${r}`)}
                  >
                    {r}
                  </button>
                {/each}
                {#each cleanReadings(itemA.u).slice(0, 4) as r}
                  <button
                    type="button"
                    class="reading-pill kun"
                    class:speaking={speakingKey === `a-kun:${r}`}
                    lang="ja"
                    onclick={() => speakJa(r, `a-kun:${r}`)}
                  >
                    {r}
                  </button>
                {/each}
              </div>

              <div class="net-card-actions">
                <button
                  type="button"
                  class="secondary-btn study-cycle-btn widest-btn"
                  data-status={statusA}
                  aria-pressed={statusA !== 'unseen'}
                  aria-live="polite"
                  onclick={() => learnProgress.cycleStatus(itemA.k)}
                >
                  <span class="widest-label" data-hidden={statusA !== 'unseen' ? '' : undefined} aria-hidden={statusA !== 'unseen' ? 'true' : undefined}>+ Học</span>
                  <span class="widest-label" data-hidden={statusA !== 'learning' ? '' : undefined} aria-hidden={statusA !== 'learning' ? 'true' : undefined}>Đang học</span>
                  <span class="widest-label" data-hidden={statusA !== 'known' ? '' : undefined} aria-hidden={statusA !== 'known' ? 'true' : undefined}>Đã thuộc</span>
                </button>
                <a class="mini-link" href={kanjiHref(itemA.k)}>Trang chữ →</a>
              </div>
            </div>
          </article>
        {:else}
          <div class="net-compare-card net-card-placeholder" aria-hidden="true"></div>
        {/if}

        <!-- Right Card (charB — orange diff) -->
        {#if itemB}
          {@const statusB = learnProgress.getStatus(itemB.k)}
          <article class="net-compare-card diff-right" aria-label={`Chữ phải ${itemB.k}`}>
            <div class="net-stroke-wrap" aria-busy={loadingB}>
              <StrokePlayer
                char={itemB.k}
                paths={detailB?.paths ?? []}
                highlight={strokeDiff.diffB}
              />
            </div>

            <div class="net-card-body">
              <div class="net-card-title">
                <strong class="net-kanji-big" lang="ja">{itemB.k}</strong>
                <div class="net-card-ident">
                  <h3>{readingLabel(itemB)}</h3>
                  <p>{itemB.vi[0] ?? itemB.en[0] ?? 'Chưa có nghĩa'}</p>
                </div>
                <span class="net-jlpt-tag" style={`--c:${JLPT_COLORS[itemB.l]}`}>N{itemB.l}</span>
              </div>

              <div class="net-readings">
                {#each cleanReadings(itemB.o).slice(0, 4) as r}
                  <button
                    type="button"
                    class="reading-pill on"
                    class:speaking={speakingKey === `b-on:${r}`}
                    lang="ja"
                    onclick={() => speakJa(r, `b-on:${r}`)}
                  >
                    {r}
                  </button>
                {/each}
                {#each cleanReadings(itemB.u).slice(0, 4) as r}
                  <button
                    type="button"
                    class="reading-pill kun"
                    class:speaking={speakingKey === `b-kun:${r}`}
                    lang="ja"
                    onclick={() => speakJa(r, `b-kun:${r}`)}
                  >
                    {r}
                  </button>
                {/each}
              </div>

              <div class="net-card-actions">
                <button
                  type="button"
                  class="secondary-btn study-cycle-btn widest-btn"
                  data-status={statusB}
                  aria-pressed={statusB !== 'unseen'}
                  aria-live="polite"
                  onclick={() => learnProgress.cycleStatus(itemB.k)}
                >
                  <span class="widest-label" data-hidden={statusB !== 'unseen' ? '' : undefined} aria-hidden={statusB !== 'unseen' ? 'true' : undefined}>+ Học</span>
                  <span class="widest-label" data-hidden={statusB !== 'learning' ? '' : undefined} aria-hidden={statusB !== 'learning' ? 'true' : undefined}>Đang học</span>
                  <span class="widest-label" data-hidden={statusB !== 'known' ? '' : undefined} aria-hidden={statusB !== 'known' ? 'true' : undefined}>Đã thuộc</span>
                </button>
                <a class="mini-link" href={kanjiHref(itemB.k)}>Trang chữ →</a>
              </div>
            </div>
          </article>
        {:else}
          <div class="net-compare-card net-card-placeholder" aria-hidden="true"></div>
        {/if}
      </div>

      <footer class="net-diff-caption">
        <span class="net-shared-note">
          {#if visibleSharedLabels.length}
            <strong>Giống:</strong> <span lang="ja">{visibleSharedLabels.join(' · ')}</span>
          {:else}
            Nét chung giữ màu mực xám đậm
          {/if}
        </span>
        <span class="net-legend">
          <span class="net-legend-item"><i class="swatch-blue" aria-hidden="true"></i>Nét riêng chữ trái</span>
          <span class="net-legend-item"><i class="swatch-orange" aria-hidden="true"></i>Nét riêng chữ phải</span>
          <span class="net-legend-short">Xanh / Cam: nét khác biệt</span>
        </span>
      </footer>
    </section>
  </div>
</div>
