<script lang="ts">
  import { pullToDismiss } from '@/lib/pullToDismiss';
  import { onDestroy } from 'svelte';
  import gsap from 'gsap';
  import Lenis from 'lenis';
  import type { ComponentMeta, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import type { PhoneticFamily, SimilarPayload } from '@/lib/learn/types';
  import { JLPT_COLORS, cleanReadings, kanjiHref, readingLabel } from '@/lib/format';
  import { getCachedKanjiDetail, loadKanjiDetail } from '@/lib/dataClient';
  import {
    computeStrokeDiffChips,
    getFamiliesForChar,
    getLookalikesForChar,
    loadPhoneticFamilies,
    loadSimilarData,
  } from '@/lib/learn/data';
  import { learnProgress } from '@/lib/learn/progress.svelte';
  import DrawerHeader from './DrawerHeader.svelte';
  import VocabularyPager from './VocabularyPager.svelte';
  import NeighborGrid from './NeighborGrid.svelte';
  import StrokePlayer from './StrokePlayer.svelte';
  import { speakJapanese } from '@/lib/speech';

  type DrawerRightTab = 'parts' | 'similar' | 'phonetic';

  interface Props {
    kanji: KanjiIndexItem;
    detail: KanjiDetail | null;
    compMeta: ComponentMeta | null;
    byChar: Map<string, KanjiIndexItem>;
    backChar: string | null;
    keepPartId: string | null;
    chosenWordIdx: number | null;
    metaPending: boolean;
    loading: boolean;
    deferred: boolean;
    opening?: boolean;
    closing?: boolean;
    onClose: () => void;
    onBack: () => void;
    onPick: (char: string, keepPartId?: string | null, wordIdx?: number | null) => void;
    onFeedback: (kanji: KanjiIndexItem) => void;
  }

  let {
    kanji,
    detail,
    compMeta,
    byChar,
    backChar,
    keepPartId,
    chosenWordIdx,
    metaPending,
    loading,
    deferred,
    opening = false,
    closing = false,
    onClose,
    onBack,
    onPick,
    onFeedback,
  }: Props = $props();

  const RIGHT_TABS: { id: DrawerRightTab; label: string }[] = [
    { id: 'parts', label: 'Thành phần' },
    { id: 'similar', label: 'Dễ nhầm' },
    { id: 'phonetic', label: 'Họ âm On' },
  ];

  let partIdx = $state(0);
  let rightTab = $state<DrawerRightTab>('parts');
  let relPanelEl: HTMLDivElement | undefined = $state();
  let panelLenis: Lenis | null = null;
  let tickerAttached = false;
  let speakingKey = $state<string | null>(null);
  let cancelSpeech: (() => void) | null = null;

  // Lazy-loaded study relation bundles (NEVER fetched until user opens the tab)
  let similarData = $state.raw<SimilarPayload | null>(null);
  let similarLoading = $state(false);
  let similarError = $state('');
  let familiesData = $state.raw<PhoneticFamily[] | null>(null);
  let familiesLoading = $state(false);
  let familiesError = $state('');

  // Inline look-alike stroke-diff comparison state
  let compareChar = $state<string | null>(null);
  let compareDetail = $state.raw<KanjiDetail | null>(null);
  let compareLoading = $state(false);
  let compareRequest = 0;

  const studyStatus = $derived(learnProgress.getStatus(kanji.k));
  const chips = $derived(detail?.chips ?? []);

  function findDictionaryPartIndex(d: KanjiIndexItem, det: KanjiDetail | null): number {
    if (!det?.chips.length) return 0;
    if (det.alternateRadical) {
      const idx = det.chips.findIndex((c) => c.id === det.alternateRadical?.id);
      if (idx >= 0) return idx;
    }
    const variants: Record<string, string> = {
      刀: '刂', 火: '灬', 水: '氵', 人: 'ｲ亻', 手: '扌', 心: '忄', 犬: '犭',
      艸: '艹', 示: 'ネ礻', 衣: '衤', 邑: '阝', 阜: '阝', 辵: '⻌辶', 竹: '⺮',
      玉: '王', 糸: '糹', 食: '飠', 金: '釒', 言: '訁', 足: '𧾷',
    };
    let idx = det.chips.findIndex((c) => c.name === d.rad);
    if (idx < 0 && variants[d.rad]) {
      idx = det.chips.findIndex((c) => variants[d.rad].includes(c.name));
    }
    return idx >= 0 ? idx : 0;
  }

  $effect.pre(() => {
    void kanji.k;
    compareRequest++;
    compareChar = null;
    compareDetail = null;
    compareLoading = false;
    if (!detail) return;
    if (keepPartId) {
      const idx = detail.chips.findIndex((c) => c.id === keepPartId);
      partIdx = idx >= 0 ? idx : findDictionaryPartIndex(kanji, detail);
    } else {
      partIdx = findDictionaryPartIndex(kanji, detail);
    }
  });

  const activeChip = $derived(chips[partIdx] ?? null);
  const dictPartIdx = $derived(findDictionaryPartIndex(kanji, detail));

  const neighborList = $derived.by(() => {
    if (!activeChip || activeChip.id === 'extra' || !compMeta) return [];
    const chars = compMeta.exact[activeChip.id] || '';
    return [...chars]
      .map((ch) => byChar.get(ch))
      .filter((d): d is KanjiIndexItem => Boolean(d && d.k !== kanji.k))
      .sort((a, b) => b.l - a.l || (a.r || 9999) - (b.r || 9999));
  });

  const lookalikeItems = $derived.by(() => {
    if (!similarData) return [];
    return getLookalikesForChar(kanji.k, similarData)
      .map((ch) => byChar.get(ch))
      .filter((d): d is KanjiIndexItem => Boolean(d && d.k !== kanji.k));
  });

  const kanjiFamilies = $derived.by(() => {
    if (!familiesData) return [];
    return getFamiliesForChar(kanji.k, familiesData);
  });

  const compareItem = $derived(compareChar ? byChar.get(compareChar) ?? null : null);

  const strokeDiff = $derived.by(() => {
    if (!compareChar || !detail || !compareDetail) {
      return { diffA: null, diffB: null, sharedLabels: [] as string[] };
    }
    return computeStrokeDiffChips(
      kanji.k,
      detail,
      compareChar,
      compareDetail,
      similarData?.overrides,
    );
  });

  const visibleSharedLabels = $derived(
    strokeDiff.sharedLabels.filter((label) => /[^\x00-\x7F]/.test(label)),
  );

  async function ensureSimilarLoaded() {
    if (similarData || similarLoading) return;
    similarLoading = true;
    similarError = '';
    try {
      similarData = await loadSimilarData();
    } catch {
      similarError = 'Không tải được dữ liệu chữ dễ nhầm.';
    } finally {
      similarLoading = false;
    }
  }

  async function ensureFamiliesLoaded() {
    if (familiesData || familiesLoading) return;
    familiesLoading = true;
    familiesError = '';
    try {
      familiesData = await loadPhoneticFamilies();
    } catch {
      familiesError = 'Không tải được dữ liệu họ âm On.';
    } finally {
      familiesLoading = false;
    }
  }

  function selectRightTab(tab: DrawerRightTab) {
    rightTab = tab;
    if (relPanelEl) relPanelEl.scrollTop = 0;
    if (tab === 'similar') void ensureSimilarLoaded();
    else if (tab === 'phonetic') void ensureFamiliesLoaded();
  }

  function handleTabKeydown(e: KeyboardEvent) {
    const idx = RIGHT_TABS.findIndex((t) => t.id === rightTab);
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % RIGHT_TABS.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + RIGHT_TABS.length) % RIGHT_TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = RIGHT_TABS.length - 1;
    else return;
    e.preventDefault();
    const target = RIGHT_TABS[next];
    selectRightTab(target.id);
    const parent = (e.currentTarget as HTMLElement).parentElement;
    parent?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  function selectCompare(char: string) {
    if (compareChar === char) return;
    compareChar = char;
    const req = ++compareRequest;
    const cached = getCachedKanjiDetail(char);
    compareDetail = cached;
    compareLoading = !cached;
    if (!cached) {
      loadKanjiDetail(char)
        .catch(() => null)
        .then((det) => {
          if (req !== compareRequest || compareChar !== char) return;
          compareDetail = det;
          compareLoading = false;
        });
    }
  }

  function lenisTick(time: number) {
    panelLenis?.raf(time * 1000);
  }

  function destroyLenis() {
    if (tickerAttached) {
      gsap.ticker.remove(lenisTick);
      tickerAttached = false;
    }
    if (panelLenis) {
      try {
        panelLenis.destroy();
      } catch {}
      panelLenis = null;
    }
  }

  // Re-initialize Lenis cleanly when drawer opens/closes, tab changes, or comparison toggles.
  $effect(() => {
    const el = relPanelEl;
    const isOpening = opening;
    const isClosing = closing;
    const tab = rightTab;
    void compareChar;
    void compareLoading;
    void activeChip?.id;
    void neighborList.length;
    void lookalikeItems.length;
    void kanjiFamilies.length;
    destroyLenis();
    if (isOpening || isClosing || !el || !el.firstElementChild) return;
    if (tab === 'parts' && !neighborList.length) return;
    if (window.matchMedia('(max-width: 900px), (prefers-reduced-motion: reduce)').matches) return;
    const raf = requestAnimationFrame(() => {
      if (!el.isConnected || !el.firstElementChild) return;
      panelLenis = new Lenis({
        wrapper: el,
        content: el.firstElementChild as HTMLElement,
        smoothWheel: true,
        lerp: 0.16,
      });
      gsap.ticker.add(lenisTick);
      tickerAttached = true;
    });
    return () => {
      cancelAnimationFrame(raf);
      destroyLenis();
    };
  });

  onDestroy(() => {
    cancelSpeech?.();
    cancelSpeech = null;
    destroyLenis();
  });

  function speakJa(text: string, key: string) {
    if (!text) return;
    speakingKey = key;
    cancelSpeech = speakJapanese(text, () => {
      if (speakingKey === key) speakingKey = null;
    });
  }

  function symbolText(id: string): string {
    if (id === 'extra') return 'Nét khác';
    const meta = compMeta?.labels[id];
    return meta ? meta[0] || meta[1] : id;
  }

  function safeGlyph(id: string): string | null {
    return compMeta?.labels[id]?.[0] || null;
  }

  function safeImage(id: string): string | null {
    return compMeta?.images[id] || null;
  }

  function matchesFamilyOn(item: KanjiIndexItem | undefined, onReading: string): boolean {
    if (!item) return false;
    return cleanReadings(item.o).includes(onReading);
  }
</script>

<section use:pullToDismiss={() => onClose()} class="drawer" aria-busy={loading || metaPending} class:revealed={deferred && !!detail} class:opening class:closing aria-label={`Chi tiết chữ ${kanji.k}`}>
  <button type="button" class="drawer-close" onclick={onClose} aria-label="Đóng thông tin" title="Đóng (Esc)">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="m18 6-12 12M6 6l12 12" />
    </svg>
  </button>

  <div class="drawer-left">
    <DrawerHeader {kanji} {detail} {loading} paused={opening || closing} bind:partIdx
      {dictPartIdx} {speakingKey} {speakJa} />
    <VocabularyPager {detail} {loading} {chosenWordIdx} {speakingKey} {speakJa}
      retry={() => onPick(kanji.k, keepPartId, chosenWordIdx)}>
      {#snippet links()}
        <div class="drawer-util-links">
          <button
            type="button"
            class="mini-link study-cycle-btn widest-btn"
            data-status={studyStatus}
            aria-pressed={studyStatus !== 'unseen'}
            aria-live="polite"
            onclick={() => learnProgress.cycleStatus(kanji.k)}
            title="Chuyển trạng thái học: Chưa học → Đang học → Đã thuộc"
          >
            <span class="widest-label" data-hidden={studyStatus !== 'unseen' ? '' : undefined} aria-hidden={studyStatus !== 'unseen' ? 'true' : undefined}>+ Học</span>
            <span class="widest-label" data-hidden={studyStatus !== 'learning' ? '' : undefined} aria-hidden={studyStatus !== 'learning' ? 'true' : undefined}>Đang học</span>
            <span class="widest-label" data-hidden={studyStatus !== 'known' ? '' : undefined} aria-hidden={studyStatus !== 'known' ? 'true' : undefined}>Đã thuộc</span>
          </button>
          <a class="mini-link" href={kanjiHref(kanji.k)}>Chi tiết</a>
          <button type="button" class="mini-link" onclick={() => onFeedback(kanji)}>Góp ý</button>
        </div>
      {/snippet}
    </VocabularyPager>
  </div>

  <div class="drawer-right">
    <div class="relation-head">
      {#if backChar}
        <button type="button" class="back-btn" onclick={onBack} aria-label="Quay lại">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 12H4m0 0 6-6m-6 6 6 6" />
          </svg>
          {backChar}
        </button>
      {/if}

      <div class="drawer-tabs" role="tablist" aria-label="Liên kết Kanji" data-no-pull>
        {#each RIGHT_TABS as tab}
          <button
            type="button"
            role="tab"
            class="drawer-tab"
            id={`drawer-tab-${tab.id}`}
            aria-selected={rightTab === tab.id}
            aria-controls={`drawer-panel-${tab.id}`}
            tabindex={rightTab === tab.id ? 0 : -1}
            data-text={tab.label}
            onpointerenter={tab.id === 'similar' ? () => void ensureSimilarLoaded() : tab.id === 'phonetic' ? () => void ensureFamiliesLoaded() : undefined}
            onpointerdown={tab.id === 'similar' ? () => void ensureSimilarLoaded() : tab.id === 'phonetic' ? () => void ensureFamiliesLoaded() : undefined}
            onfocus={tab.id === 'similar' ? () => void ensureSimilarLoaded() : tab.id === 'phonetic' ? () => void ensureFamiliesLoaded() : undefined}
            onclick={() => selectRightTab(tab.id)}
            onkeydown={handleTabKeydown}
          >
            {tab.label}
          </button>
        {/each}
      </div>
    </div>

    <div class="rel-panel" bind:this={relPanelEl}>
      <div class="rel-panel-inner">
        <div id="drawer-panel-parts" role="tabpanel" aria-labelledby="drawer-tab-parts" hidden={rightTab !== 'parts'}>
          {#if activeChip && compMeta}
            <div class="relation-subhead">
              <strong>
                {activeChip.id === 'extra' ? '' : 'Cùng thành phần'}
                {#if compMeta?.images[activeChip.id]}
                  <img class="symbol-img" width="18" height="18" src={compMeta.images[activeChip.id]} alt={symbolText(activeChip.id)} />
                {:else}
                  <b lang="ja">{symbolText(activeChip.id)}</b>
                {/if}
              </strong>
              <small>· {neighborList.length} chữ</small>
            </div>
          {/if}

          {#if loading || metaPending}
            <div class="results-grid" aria-hidden="true">
              {#each Array(14) as _}<div class="drawer-placeholder"></div>{/each}
            </div>
          {:else if !detail || !compMeta}
            <p class="drawer-empty-note">Chưa có dữ liệu liên quan.</p>
          {:else if activeChip?.id === 'extra'}
            <p class="drawer-empty-note">Các nét này nằm ngoài nhóm thành phần WaniKani.</p>
          {:else if !neighborList.length}
            <p class="drawer-empty-note">Chưa tìm thấy chữ khác trong nhóm này.</p>
          {:else}
            <NeighborGrid
              items={neighborList}
              componentId={activeChip?.id}
              panel={relPanelEl}
              paused={opening || closing || rightTab !== 'parts'}
              onPick={char => onPick(char, activeChip?.id ?? null, null)}
            />
          {/if}
        </div>
        {#if rightTab === 'similar'}
          <div id="drawer-panel-similar" role="tabpanel" aria-labelledby="drawer-tab-similar">
            {#if similarLoading}
              <div class="drawer-similar-list" aria-hidden="true">
                {#each Array(6) as _}<div class="drawer-placeholder" style="height:56px"></div>{/each}
              </div>
            {:else if similarError}
              <p class="drawer-empty-note">{similarError}</p>
            {:else if !lookalikeItems.length}
              <p class="drawer-empty-note">Chưa ghi nhận chữ dễ nhầm nổi bật cho chữ này.</p>
            {:else}
              <div class="relation-subhead">
                <strong>Chữ dễ nhầm với <b lang="ja">{kanji.k}</b></strong>
                <small>· {lookalikeItems.length} chữ</small>
              </div>

              <div class="drawer-similar-list" data-no-pull>
                {#each lookalikeItems as item (item.k)}
                  <button
                    type="button"
                    class="drawer-similar-chip"
                    class:active={compareChar === item.k}
                    aria-pressed={compareChar === item.k}
                    style={`--jlpt:${JLPT_COLORS[item.l]}`}
                    onclick={() => selectCompare(item.k)}
                  >
                    <b lang="ja">{item.k}</b>
                    <span>{readingLabel(item)}</span>
                  </button>
                {/each}
              </div>

              {#if compareChar && compareItem}
                <div class="drawer-compare-strip">
                  <div class="drawer-compare-pair">
                    <div class="drawer-compare-card diff-left">
                      <StrokePlayer
                        char={kanji.k}
                        paths={detail?.paths ?? []}
                        highlight={strokeDiff.diffA}
                        compact={true}
                      />
                      <div class="drawer-compare-meta">
                        <strong lang="ja">{kanji.k}</strong>
                        <span>{readingLabel(kanji)}</span>
                      </div>
                    </div>

                    <div class="drawer-compare-card diff-right">
                      <StrokePlayer
                        char={compareChar}
                        paths={compareDetail?.paths ?? []}
                        highlight={strokeDiff.diffB}
                        compact={true}
                      />
                      <div class="drawer-compare-meta">
                        <strong lang="ja">{compareChar}</strong>
                        <span>{readingLabel(compareItem)}</span>
                      </div>
                    </div>
                  </div>

                  <div class="drawer-compare-foot">
                    <span class="drawer-compare-legend">
                      <i class="swatch-blue" aria-hidden="true"></i>
                      <i class="swatch-orange" aria-hidden="true"></i>
                      {#if compareLoading}
                        Đang nạp nét so sánh…
                      {:else if visibleSharedLabels.length}
                        Giống: {visibleSharedLabels.join(' · ')}
                      {:else}
                        Xanh / Cam: nét khác biệt
                      {/if}
                    </span>
                    <div class="drawer-compare-actions">
                      <button type="button" class="mini-link" onclick={() => compareChar && onPick(compareChar, null, null)}>
                        Mở {compareChar}
                      </button>
                      <a
                        class="mini-link drawer-compare-cta"
                        href={`/hoc?tab=mang-luoi&k=${encodeURIComponent(kanji.k)}&vs=${encodeURIComponent(compareChar)}`}
                      >
                        Mở phòng so sánh →
                      </a>
                    </div>
                  </div>
                </div>
              {:else}
                <p class="drawer-empty-note drawer-compare-hint">
                  Chọn một chữ ở trên để đối chiếu trực tiếp nét khác biệt.
                </p>
              {/if}
            {/if}
          </div>
        {:else if rightTab === 'phonetic'}
          <div id="drawer-panel-phonetic" role="tabpanel" aria-labelledby="drawer-tab-phonetic">
            {#if familiesLoading}
              <p class="drawer-empty-note">Đang nạp dữ liệu họ âm On…</p>
            {:else if familiesError}
              <p class="drawer-empty-note">{familiesError}</p>
            {:else if !kanjiFamilies.length}
              <p class="drawer-empty-note">Chữ này chưa thuộc họ âm On nổi bật.</p>
            {:else}
              <div class="drawer-phonetic-stack">
                {#each kanjiFamilies as fam (fam.id)}
                  {@const glyph = safeGlyph(fam.id)}
                  {@const imgSrc = safeImage(fam.id)}
                  <div class="drawer-phonetic-card">
                    <div class="drawer-phonetic-head">
                      <span class="drawer-phonetic-title">
                        Chung thành phần
                        {#if glyph}
                          <b class="drawer-phonetic-sym" lang="ja">{glyph}</b>
                        {:else if imgSrc}
                          <img class="symbol-img" width="18" height="18" src={imgSrc} alt="Thành phần" />
                        {/if}
                        <span class="tabular-num">· {fam.matchCount}/{fam.totalCount} chữ đọc</span>
                        <button
                          type="button"
                          class="reading-pill on drawer-phonetic-on"
                          class:speaking={speakingKey === `fam:${fam.id}`}
                          lang="ja"
                          onclick={() => speakJa(fam.on, `fam:${fam.id}`)}
                          title={`Nghe phát âm ${fam.on}`}
                        >
                          {fam.on}
                        </button>
                      </span>
                      <a class="mini-link" href={`/hoc?tab=mang-luoi&family=${encodeURIComponent(fam.id)}`}>
                        Xem toàn bộ họ →
                      </a>
                    </div>

                    <div class="drawer-phonetic-members">
                      {#each fam.members as m (m)}
                        {@const item = byChar.get(m)}
                        {@const isRegular = matchesFamilyOn(item, fam.on)}
                        <button
                          type="button"
                          class="drawer-phonetic-pill"
                          class:current={m === kanji.k}
                          class:exception={!isRegular}
                          onclick={() => m !== kanji.k && onPick(m, null, null)}
                          title={item ? `${m} · ${readingLabel(item)}${isRegular ? '' : ' · Ngoại lệ'}` : m}
                        >
                          <b lang="ja">{m}</b>
                          {#if item}
                            <span>{readingLabel(item)}</span>
                          {/if}
                        </button>
                      {/each}
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
</section>
