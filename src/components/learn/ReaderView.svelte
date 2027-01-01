<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { kanjiHref, readingLabel } from '@/lib/format';
  import { learnProgress } from '@/lib/learn/progress.svelte';
  import {
    analyzeJapaneseText,
    buildReaderIndex,
    computeVocabUnlocks,
    type ReaderIndex,
  } from '@/lib/learn/reader';
  import { SAMPLE_PASSAGES, STARTER_PACKS } from '@/lib/learn/starters';
  import type { LearnStatus, ReaderToken } from '@/lib/learn/types';
  import { speakJapanese } from '@/lib/speech';
  import type { KanjiIndexItem, LexSearchTuple } from '@/lib/types';
  import { vocabularyMeaning } from '@/lib/vocabulary';

  interface Props {
    byChar: Map<string, KanjiIndexItem>;
    lex: LexSearchTuple[] | null;
    lexLoading: boolean;
    onOpenNetwork: (char: string) => void;
  }

  let { byChar, lex, lexLoading, onOpenNetwork }: Props = $props();

  const EMPTY_INDEX: ReaderIndex = { entries: [], bySurface: new Map(), maxWordLen: 0 };

  let mobilePane = $state<'passage' | 'unlocks'>('passage');
  let inputText = $state(SAMPLE_PASSAGES[0].text);
  let showFurigana = $state(true);
  let showTranslation = $state(false);
  let unlockScope = $state<'all' | 'known'>('all');
  let unlockTab = $state<'known' | 'next'>('known');
  let hideUnlockReadings = $state(false);

  let selectedChar = $state<string | null>(null);
  let selectedToken = $state<ReaderToken | null>(null);
  let lastTriggerEl = $state<HTMLElement | null>(null);
  let popoverEl = $state<HTMLElement | null>(null);
  let cancelSpeech: (() => void) | null = null;

  const readerIdx = $derived(lex ? buildReaderIndex(lex) : EMPTY_INDEX);

  const matchedSample = $derived.by(() => {
    const trimmed = inputText.trim();
    if (!trimmed) return null;
    return SAMPLE_PASSAGES.find((p) => p.text.trim() === trimmed) ?? null;
  });

  const analysis = $derived(
    analyzeJapaneseText(
      inputText,
      byChar,
      readerIdx,
      lex ?? [],
      (ch) => learnProgress.getStatus(ch),
    ),
  );

  const activeKnownSet = $derived.by(() => {
    const known = learnProgress.knownSet;
    if (unlockScope === 'known') return known;
    const merged = new Set(known);
    for (const ch of learnProgress.learningSet) merged.add(ch);
    return merged;
  });

  const unlocks = $derived(
    lex && readerIdx.entries.length > 0
      ? computeVocabUnlocks(readerIdx, lex, activeKnownSet, 120)
      : null,
  );

  const selectedKanji = $derived(selectedChar ? byChar.get(selectedChar) ?? null : null);
  const selectedStatus = $derived<LearnStatus>(
    selectedChar ? learnProgress.getStatus(selectedChar) : 'unseen',
  );

  onDestroy(() => {
    stopSpeech();
  });

  function stopSpeech() {
    if (cancelSpeech) {
      const stop = cancelSpeech;
      cancelSpeech = null;
      stop();
    }
  }

  function playText(text: string) {
    if (!text) return;
    stopSpeech();
    cancelSpeech = speakJapanese(text, () => {
      cancelSpeech = null;
    });
  }

  function applySample(text: string) {
    inputText = text;
    showTranslation = false;
    closePopover(false);
  }

  function clearText() {
    inputText = '';
    showTranslation = false;
    closePopover(false);
  }

  function enrollUnknowns() {
    if (analysis.unknownChars.length === 0) return;
    learnProgress.enrollMany(analysis.unknownChars);
  }

  function enrollStarterN5() {
    learnProgress.enrollMany([...STARTER_PACKS[0].chars]);
  }

  async function openCharPopover(ch: string, token: ReaderToken, el: HTMLElement) {
    lastTriggerEl = el;
    selectedChar = ch;
    selectedToken = token;
    await tick();
    popoverEl?.focus({ preventScroll: true });
  }

  function closePopover(restoreFocus = true) {
    if (!selectedChar) return;
    selectedChar = null;
    selectedToken = null;
    if (restoreFocus && lastTriggerEl) {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && selectedChar) {
      e.preventDefault();
      closePopover(true);
    }
  }

  function handlePassageAreaClick(e: MouseEvent) {
    if (!selectedChar) return;
    const target = e.target as Node | null;
    if (popoverEl?.contains(target)) return;
    if ((target as HTMLElement | null)?.closest?.('.k-tok')) return;
    closePopover(false);
  }

  function hasHanChar(token: ReaderToken): boolean {
    return token.chars.some((c) => c.isHan);
  }

  function hasNewline(text: string): boolean {
    return text.includes('\n');
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} onclick={handlePassageAreaClick} />

<div class="reader-shell">
  <!-- Mobile segmented switcher -->
  <div class="mobile-switch" role="tablist" aria-label="Chuyển khu vực đọc">
      <button
      type="button"
      role="tab"
      aria-selected={mobilePane === 'passage'}
      data-active={mobilePane === 'passage'}
      data-text="Phân tích bài đọc"
      class="seg-btn"
      onclick={() => (mobilePane = 'passage')}
    >
      <span>Phân tích bài đọc</span>
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={mobilePane === 'unlocks'}
      data-active={mobilePane === 'unlocks'}
      data-text="Từ mở khóa"
      class="seg-btn"
      onclick={() => (mobilePane = 'unlocks')}
    >
      <span>Từ mở khóa</span>
    </button>
  </div>

  <div class="reader-grid">
    <!-- Pane 1: Paste-to-study -->
    <section
      class="pane pane-passage"
      class:is-mobile-hidden={mobilePane !== 'passage'}
      aria-label="Phân tích bài đọc"
    >
      <div class="pane-head">
        <div class="sample-chips" role="group" aria-label="Đoạn văn mẫu">
          {#each SAMPLE_PASSAGES as sample (sample.id)}
            <button
              type="button"
              class="sample-chip"
              data-active={matchedSample?.id === sample.id}
              onclick={() => applySample(sample.text)}
            >
              <span class="chip-lvl">{sample.level}</span>
              <span>{sample.title}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class="input-block">
        <textarea
          class="passage-input"
          rows="3"
          bind:value={inputText}
          placeholder="Dán đoạn văn tiếng Nhật bất kỳ để phân tích chữ mới..."
          aria-label="Đoạn văn tiếng Nhật"
          data-testid="reader-textarea"
        ></textarea>
        <button
          type="button"
          class="clear-btn"
          disabled={!inputText}
          onclick={clearText}
        >
          Xóa
        </button>
      </div>

      <div class="coverage-bar">
        <div class="coverage-stats">
          <span class="cov-main">
            Đã biết <strong>{analysis.coveragePct}%</strong>
          </span>
          <span class="cov-sep" aria-hidden="true">·</span>
          <span class="cov-new">
            {analysis.unknownChars.length} chữ mới
          </span>
        </div>

        <div class="coverage-tools">
          <button
            type="button"
            class="mini-toggle"
            aria-pressed={showFurigana}
            data-active={showFurigana}
            data-testid="reader-furigana-toggle"
            onclick={() => (showFurigana = !showFurigana)}
          >
            Hiện cách đọc
          </button>

          <button
            type="button"
            class="mini-toggle"
            class:is-invisible={!matchedSample}
            aria-pressed={showTranslation}
            data-active={showTranslation}
            tabindex={matchedSample ? 0 : -1}
            aria-hidden={!matchedSample}
            onclick={() => (showTranslation = !showTranslation)}
          >
            Bản dịch mẫu
          </button>

          <button
            type="button"
            class="add-all-btn"
            data-testid="reader-add-all-btn"
            disabled={analysis.unknownChars.length === 0}
            onclick={enrollUnknowns}
          >
            Thêm {analysis.unknownChars.length} chữ mới vào ôn
          </button>
        </div>
      </div>

      <div class="pane-scroll">
        {#if inputText.trim().length === 0}
          <div class="empty-passage">
            Dán một đoạn tiếng Nhật hoặc chọn bài mẫu N5 / N4 / N3 phía trên để bắt đầu phân tích.
          </div>
        {:else if !lex && lexLoading}
          <div class="empty-passage" style="min-height: 164px;" aria-busy="true">
            Đang nạp từ điển tiếng Nhật…
          </div>
        {:else}
          <div
            class="passage-body"
            lang="ja"
            data-hide-furigana={!showFurigana}
            data-testid="reader-passage"
          >
            {#each analysis.tokens as token, tIdx (tIdx)}
              {#if hasNewline(token.text)}
                <br />
              {:else if token.isWord && token.reading && hasHanChar(token)}
                <ruby class="tok-ruby">
                  {#each token.chars as c, cIdx (cIdx)}
                    {#if c.status !== 'unsupported'}
                      <button
                        type="button"
                        class="k-tok"
                        data-status={c.status}
                        aria-label={`Tra chữ ${c.ch}`}
                        onclick={(e) => openCharPopover(c.ch, token, e.currentTarget)}
                      >{c.ch}</button>
                    {:else}
                      <span class="plain-ch">{c.ch}</span>
                    {/if}
                  {/each}
                  <rt class="tok-rt" aria-hidden={!showFurigana}>{token.reading}</rt>
                </ruby>
              {:else}
                {#each token.chars as c, cIdx (cIdx)}
                  {#if c.status !== 'unsupported'}
                    <button
                      type="button"
                      class="k-tok"
                      data-status={c.status}
                      aria-label={`Tra chữ ${c.ch}`}
                      onclick={(e) => openCharPopover(c.ch, token, e.currentTarget)}
                    >{c.ch}</button>
                  {:else}
                    <span class="plain-ch">{c.ch}</span>
                  {/if}
                {/each}
              {/if}
            {/each}
          </div>

          <div class="legend-row" aria-hidden="true">
            <span class="legend-item"><i class="dot dot-unseen"></i>Chữ mới</span>
            <span class="legend-item"><i class="dot dot-learning"></i>Đang học</span>
            <span class="legend-item"><i class="dot dot-known"></i>Đã thuộc</span>
          </div>

          {#if matchedSample}
            <div class="sample-translation" data-visible={showTranslation} aria-hidden={!showTranslation}>
              <span class="tr-label">Bản dịch tham khảo</span>
              <p>{matchedSample.translation}</p>
            </div>
          {/if}
        {/if}
      </div>

      <!-- Quick Kanji Lookup Popover (anchored cleanly as overlay, zero layout shift) -->
      <div
        bind:this={popoverEl}
        class="lookup-popover"
        role="dialog"
        aria-label="Tra nhanh Kanji"
        tabindex="-1"
        data-open={selectedChar !== null && selectedKanji !== null}
        data-testid="reader-popover"
      >
        {#if selectedChar && selectedKanji}
          <div class="pop-head">
            <div class="pop-title">
              <span class="pop-glyph" lang="ja">{selectedChar}</span>
              <div class="pop-info">
                <strong>{readingLabel(selectedKanji)}</strong>
                <span>{selectedKanji.vi.join('; ') || selectedKanji.en.join('; ') || '—'}</span>
              </div>
            </div>
            <button
              type="button"
              class="pop-close"
              aria-label="Đóng"
              onclick={() => closePopover(true)}
            >
              ×
            </button>
          </div>

          {#if selectedToken?.isWord && selectedToken.reading}
            <div class="pop-context">
              <button
                type="button"
                class="pop-word-btn"
                lang="ja"
                onclick={() => playText(selectedToken?.reading || selectedToken?.text || '')}
              >
                {selectedToken.text}
                <span class="pop-word-read">({selectedToken.reading})</span>
              </button>
              {#if selectedToken.meaning}
                <span class="pop-word-mean">{vocabularyMeaning(selectedToken.meaning)}</span>
              {/if}
            </div>
          {/if}

          <div class="pop-readings">
            {#each selectedKanji.o.slice(0, 4) as r (r)}
              <button type="button" class="read-pill read-on" lang="ja" onclick={() => playText(r)}>
                {r}
              </button>
            {/each}
            {#each selectedKanji.u.slice(0, 4) as r (r)}
              <button type="button" class="read-pill read-kun" lang="ja" onclick={() => playText(r)}>
                {r}
              </button>
            {/each}
          </div>

          <div class="pop-actions">
            <button
              type="button"
              class="pop-status-btn"
              data-status={selectedStatus}
              onclick={() => {
                if (selectedChar) learnProgress.cycleStatus(selectedChar);
              }}
            >
              <span class="btn-labels">
                <span data-hidden={selectedStatus !== 'unseen'}>+ Học</span>
                <span data-hidden={selectedStatus !== 'learning'}>Đang học</span>
                <span data-hidden={selectedStatus !== 'known'}>Đã thuộc</span>
              </span>
            </button>

            <button
              type="button"
              class="pop-action-btn"
              onclick={() => {
                if (selectedChar) onOpenNetwork(selectedChar);
              }}
            >
              So sánh
            </button>

            <a class="pop-action-btn pop-detail-link" href={kanjiHref(selectedChar)}>
              Chi tiết
            </a>
          </div>
        {/if}
      </div>
    </section>

    <!-- Pane 2: Unlocked vocabulary -->
    <section
      class="pane pane-unlocks"
      class:is-mobile-hidden={mobilePane !== 'unlocks'}
      aria-label="Từ vựng mở khóa theo vốn chữ của bạn"
    >
      <div class="unlocks-head">
        <div class="unlocks-title-row">
          <h2>Từ vựng mở khóa</h2>
          <div class="scope-switch" role="group" aria-label="Phạm vi chữ tính mở khóa">
            <button
              type="button"
              class="scope-btn"
              aria-pressed={unlockScope === 'all'}
              data-active={unlockScope === 'all'}
              onclick={() => (unlockScope = 'all')}
            >
              Đang học + Đã thuộc
            </button>
            <button
              type="button"
              class="scope-btn"
              aria-pressed={unlockScope === 'known'}
              data-active={unlockScope === 'known'}
              onclick={() => (unlockScope = 'known')}
            >
              Chỉ đã thuộc
            </button>
          </div>
        </div>

        <div class="unlocks-tabs-row">
          <div class="unlock-tabs" role="tablist" aria-label="Nhóm từ vựng mở khóa">
            <button
              type="button"
              role="tab"
              aria-selected={unlockTab === 'known'}
              data-active={unlockTab === 'known'}
              data-text="Đọc được ngay (9999)"
              data-testid="unlocks-tab-known"
              class="u-tab"
              onclick={() => (unlockTab = 'known')}
            >
              <span class="tab-label">Đọc được ngay <span class="tab-num">({unlocks?.knownTotal ?? 0})</span></span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={unlockTab === 'next'}
              data-active={unlockTab === 'next'}
              data-text="Sắp mở khóa +1 (9999)"
              data-testid="unlocks-tab-next"
              class="u-tab"
              onclick={() => (unlockTab = 'next')}
            >
              <span class="tab-label">Sắp mở khóa +1 <span class="tab-num">({unlocks?.iPlusOneTotal ?? 0})</span></span>
            </button>
          </div>

          <button
            type="button"
            class="mini-toggle"
            aria-pressed={hideUnlockReadings}
            data-active={hideUnlockReadings}
            onclick={() => (hideUnlockReadings = !hideUnlockReadings)}
          >
            Ẩn cách đọc
          </button>
        </div>
      </div>

      <div class="pane-scroll">
        {#if learnProgress.trackedCount === 0}
          <div class="unlock-cold">
            <h3>Mở khóa từ vựng thật từ chính vốn chữ của bạn</h3>
            <p>Chỉ cần bắt đầu với 10 chữ N5 đầu tiên, bạn sẽ đọc được ngay hơn 350 từ vựng thông dụng.</p>
            <button type="button" class="primary-small-btn" onclick={enrollStarterN5}>
              Bắt đầu 10 chữ N5
            </button>
          </div>
        {:else if lexLoading || !unlocks}
          <div class="skeleton-list" aria-label="Đang tải từ vựng">
            {#each Array.from({ length: 8 }) as _, idx (idx)}
              <div class="skeleton-row">
                <div class="sk-line sk-w1"></div>
                <div class="sk-line sk-w2"></div>
              </div>
            {/each}
          </div>
        {:else}
          {@const items = unlockTab === 'known' ? unlocks.knownWords : unlocks.iPlusOneWords}
          {#if items.length === 0}
            <div class="empty-unlocks">
              {#if unlockScope === 'known' && learnProgress.knownSet.size === 0}
                Chưa có chữ nào ở trạng thái Đã thuộc. Chuyển sang <strong>Đang học + Đã thuộc</strong> để xem ngay từ vựng đang mở khóa.
              {:else}
                Chưa có từ phù hợp trong nhóm này. Hãy thêm vài chữ mới ở khung bên trái.
              {/if}
            </div>
          {:else}
            <ul class="unlock-list" data-hide-readings={hideUnlockReadings}>
              {#each items as item (item.index)}
                <li class="unlock-row">
                  <button
                    type="button"
                    class="u-main"
                    onclick={() => playText(item.reading || item.word)}
                  >
                    <div class="u-word-line">
                      <span class="u-word" lang="ja">{item.word}</span>
                      <span class="u-reading" lang="ja" aria-hidden={hideUnlockReadings}>
                        {item.reading}
                      </span>
                      {#if item.level}
                        <span class="u-lvl">{item.level}</span>
                      {/if}
                    </div>
                    <span class="u-meaning">{vocabularyMeaning(item.meaning)}</span>
                  </button>

                  {#if unlockTab === 'next' && item.missingChar}
                    <button
                      type="button"
                      class="enroll-pill"
                      aria-label={`Thêm chữ ${item.missingChar} vào danh sách ôn`}
                      onclick={() => learnProgress.enrollMany([item.missingChar!])}
                    >
                      + <span lang="ja">{item.missingChar}</span>
                    </button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        {/if}
      </div>
    </section>
  </div>
</div>

<style>
  .reader-shell {
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
    width: 100%;
    max-width: var(--rail-w, 1240px);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mobile-switch {
    display: none;
  }

  .reader-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
    gap: 18px;
    height: calc(100svh - var(--head, 80px) - 72px);
    min-height: 520px;
  }

  .pane {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    border-radius: 20px;
    background: var(
      --glass,
      linear-gradient(128deg, rgba(255, 255, 255, 0.84), rgba(255, 255, 255, 0.56))
    );
    box-shadow:
      var(--rim, inset 0 0 0 1px rgba(255, 255, 255, 0.92)),
      var(--shadow, 0 18px 42px -18px rgba(22, 48, 66, 0.22), 0 3px 10px rgba(16, 40, 56, 0.06));
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
  }

  .pane-head {
    padding: 14px 16px 10px;
    border-bottom: 1px solid var(--rule, rgba(15, 23, 29, 0.08));
  }

  .sample-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .sample-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px 0 6px;
    border-radius: 999px;
    border: 1px solid rgba(15, 23, 29, 0.1);
    background: rgba(255, 255, 255, 0.72);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition:
      transform 160ms var(--ease-out),
      background-color 160ms ease,
      border-color 160ms ease,
      color 160ms ease;
  }

  .sample-chip:active {
    transform: scale(0.97);
  }

  .sample-chip[data-active='true'] {
    background: rgba(17, 108, 169, 0.11);
    border-color: rgba(17, 108, 169, 0.34);
    color: var(--accent, #116ca9);
  }

  .chip-lvl {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 18px;
    padding: 0 6px;
    border-radius: 999px;
    background: rgba(15, 23, 29, 0.07);
    font-size: 10.5px;
    font-weight: 700;
  }

  .sample-chip[data-active='true'] .chip-lvl {
    background: rgba(17, 108, 169, 0.18);
  }

  .input-block {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 12px 16px 8px;
  }

  .passage-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 70px;
    max-height: 132px;
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid rgba(15, 23, 29, 0.12);
    background: rgba(255, 255, 255, 0.86);
    color: var(--ink, #0f171d);
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 14px;
    line-height: 1.55;
    resize: vertical;
    outline: none;
    transition: border-color 160ms ease, box-shadow 160ms ease;
  }

  .passage-input:focus {
    border-color: var(--accent, #116ca9);
    box-shadow: 0 0 0 3px rgba(17, 108, 169, 0.12);
  }

  .clear-btn {
    flex: 0 0 auto;
    height: 32px;
    padding: 0 11px;
    border-radius: 9px;
    border: 1px solid rgba(15, 23, 29, 0.1);
    background: rgba(255, 255, 255, 0.7);
    color: var(--muted, #516370);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 160ms ease;
  }

  .clear-btn:active:not(:disabled) {
    transform: scale(0.97);
  }

  .clear-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .coverage-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 16px 10px;
    border-bottom: 1px solid var(--rule, rgba(15, 23, 29, 0.08));
  }

  .coverage-stats {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--muted, #516370);
    min-width: 23ch;
    white-space: nowrap;
  }

  .cov-main strong {
    color: var(--ink, #0f171d);
    font-weight: 700;
  }

  .cov-new {
    color: #936400;
    font-weight: 600;
  }

  .coverage-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .mini-toggle {
    height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid rgba(15, 23, 29, 0.11);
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

  .mini-toggle:active {
    transform: scale(0.97);
  }

  .mini-toggle[data-active='true'] {
    background: rgba(17, 108, 169, 0.11);
    border-color: rgba(17, 108, 169, 0.34);
    color: var(--accent, #116ca9);
  }

  .mini-toggle.is-invisible {
    visibility: hidden;
    pointer-events: none;
  }

  .add-all-btn {
    height: 28px;
    min-width: 23ch;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid transparent;
    background: var(--ink, #0f171d);
    color: #ffffff;
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    white-space: nowrap;
    transition: transform 160ms var(--ease-out), background-color 160ms ease, opacity 160ms ease;
  }

  .add-all-btn:active:not(:disabled) {
    transform: scale(0.97);
  }

  .add-all-btn:disabled {
    opacity: 0.38;
    cursor: default;
  }

  .pane-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    padding: 18px 20px 28px;
  }

  .empty-passage,
  .empty-unlocks {
    font-size: 14px;
    line-height: 1.55;
    color: var(--muted, #516370);
    padding: 20px 4px;
  }

  /* Annotated passage: constant line-height + visibility:hidden keeps 0.0px shift */
  .passage-body {
    max-width: 66ch;
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: clamp(19px, 2.2vw, 22px);
    line-height: 2.25;
    color: var(--ink, #0f171d);
    word-break: break-word;
  }

  .tok-ruby {
    ruby-position: over;
    ruby-align: center;
  }

  .tok-rt {
    font-size: 0.5em;
    font-weight: 500;
    color: var(--muted, #516370);
    line-height: 1;
    user-select: none;
    visibility: visible;
  }

  .passage-body[data-hide-furigana='true'] .tok-rt {
    visibility: hidden;
  }

  .plain-ch {
    font-size: inherit;
  }

  .k-tok {
    display: inline;
    margin: 0;
    padding: 0 1px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    cursor: pointer;
    vertical-align: baseline;
    transition: background-color 140ms ease;
  }

  .k-tok[data-status='unseen'] {
    box-shadow: inset 0 -2px 0 rgba(216, 151, 11, 0.72);
    background: rgba(216, 151, 11, 0.08);
  }

  .k-tok[data-status='learning'] {
    box-shadow: inset 0 -2px 0 rgba(17, 108, 169, 0.62);
    background: rgba(17, 108, 169, 0.05);
  }

  .k-tok[data-status='known'] {
    box-shadow: none;
  }

  .legend-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 20px;
    padding-top: 12px;
    border-top: 1px solid var(--rule, rgba(15, 23, 29, 0.08));
    font-size: 12px;
    color: var(--muted, #516370);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .dot {
    display: inline-block;
    width: 12px;
    height: 3px;
    border-radius: 2px;
  }

  .dot-unseen {
    background: rgba(216, 151, 11, 0.85);
  }

  .dot-learning {
    background: rgba(17, 108, 169, 0.75);
  }

  .dot-known {
    background: rgba(15, 23, 29, 0.25);
  }

  .sample-translation {
    margin-top: 14px;
    padding: 12px 14px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.66);
    border: 1px solid rgba(15, 23, 29, 0.08);
    opacity: 0;
    visibility: hidden;
    transition: opacity 180ms var(--ease-out), visibility 180ms linear;
  }

  .sample-translation[data-visible='true'] {
    opacity: 1;
    visibility: visible;
  }

  .tr-label {
    display: block;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted, #516370);
    margin-bottom: 4px;
  }

  .sample-translation p {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--ink, #0f171d);
  }

  /* Quick Kanji lookup popover */
  .lookup-popover {
    position: absolute;
    right: 14px;
    bottom: 14px;
    z-index: 20;
    width: min(320px, calc(100% - 28px));
    padding: 14px 14px 12px;
    border-radius: 16px;
    background: rgba(251, 253, 254, 0.96);
    box-shadow:
      inset 0 0 0 1px rgba(15, 23, 29, 0.1),
      0 18px 36px -14px rgba(16, 40, 56, 0.34);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    transform-origin: bottom right;
    opacity: 0;
    visibility: hidden;
    transform: scale(0.96);
    pointer-events: none;
    outline: none;
    transition:
      opacity 180ms var(--ease-out),
      transform 180ms var(--ease-out),
      visibility 0ms linear 180ms;
  }

  .lookup-popover[data-open='true'] {
    opacity: 1;
    visibility: visible;
    transform: scale(1);
    pointer-events: auto;
    transition:
      opacity 180ms var(--ease-out),
      transform 180ms var(--ease-out),
      visibility 0ms linear 0ms;
  }

  .pop-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .pop-title {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .pop-glyph {
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 38px;
    line-height: 1;
    font-weight: 500;
    color: var(--ink, #0f171d);
  }

  .pop-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .pop-info strong {
    font-size: 14.5px;
    font-weight: 700;
    color: var(--ink, #0f171d);
  }

  .pop-info span {
    font-size: 12.5px;
    color: var(--muted, #516370);
    line-height: 1.35;
  }

  .pop-close {
    flex: 0 0 26px;
    height: 26px;
    border-radius: 999px;
    border: none;
    background: rgba(15, 23, 29, 0.06);
    color: var(--muted, #516370);
    font-size: 17px;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .pop-context {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    margin-top: 9px;
    padding: 7px 9px;
    border-radius: 9px;
    background: rgba(15, 23, 29, 0.04);
    font-size: 12px;
  }

  .pop-word-btn {
    border: none;
    background: transparent;
    padding: 0;
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-weight: 600;
    color: var(--accent, #116ca9);
    cursor: pointer;
  }

  .pop-word-read {
    font-weight: 400;
    color: var(--muted, #516370);
  }

  .pop-word-mean {
    color: var(--ink, #0f171d);
  }

  .pop-readings {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 9px;
  }

  .read-pill {
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid transparent;
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 12px;
    cursor: pointer;
    transition: transform 160ms var(--ease-out);
  }

  .read-pill:active {
    transform: scale(0.96);
  }

  .read-on {
    background: rgba(17, 108, 169, 0.1);
    color: var(--accent, #116ca9);
  }

  .read-kun {
    background: rgba(33, 84, 92, 0.1);
    color: var(--teal, #21545c);
  }

  .pop-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 11px;
  }

  .pop-status-btn,
  .pop-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 30px;
    padding: 0 11px;
    border-radius: 9px;
    border: 1px solid rgba(15, 23, 29, 0.12);
    background: #ffffff;
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    white-space: nowrap;
    transition: transform 160ms var(--ease-out), background-color 160ms ease, border-color 160ms ease;
  }

  .pop-status-btn:active,
  .pop-action-btn:active {
    transform: scale(0.97);
  }

  .pop-status-btn[data-status='unseen'] {
    background: var(--ink, #0f171d);
    color: #ffffff;
    border-color: transparent;
  }

  .pop-status-btn[data-status='learning'] {
    background: rgba(17, 108, 169, 0.12);
    color: var(--accent, #116ca9);
    border-color: rgba(17, 108, 169, 0.34);
  }

  .pop-status-btn[data-status='known'] {
    background: rgba(104, 174, 53, 0.14);
    color: #3d7516;
    border-color: rgba(104, 174, 53, 0.38);
  }

  .btn-labels {
    display: inline-grid;
    align-items: center;
    justify-items: center;
  }

  .btn-labels > span {
    grid-area: 1 / 1;
  }

  .btn-labels > [data-hidden='true'] {
    visibility: hidden;
  }

  /* Pane 2: Unlocked vocabulary */
  .unlocks-head {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px 10px;
    border-bottom: 1px solid var(--rule, rgba(15, 23, 29, 0.08));
  }

  .unlocks-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .unlocks-title-row h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--ink, #0f171d);
  }

  .scope-switch {
    display: inline-flex;
    padding: 2px;
    border-radius: 999px;
    background: rgba(15, 23, 29, 0.06);
    gap: 2px;
  }

  .scope-btn {
    height: 24px;
    padding: 0 9px;
    border-radius: 999px;
    border: none;
    background: transparent;
    color: var(--muted, #516370);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .scope-btn[data-active='true'] {
    background: #ffffff;
    color: var(--ink, #0f171d);
    box-shadow: 0 1px 3px rgba(15, 23, 29, 0.12);
    font-weight: 600;
  }

  .unlocks-tabs-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .unlock-tabs {
    display: inline-flex;
    gap: 4px;
  }

  .u-tab,
  .seg-btn {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 5px 10px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted, #516370);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .u-tab::after,
  .seg-btn::after {
    content: attr(data-text);
    font-weight: 600;
    visibility: hidden;
    display: block;
    height: 0;
    overflow: hidden;
  }

  .u-tab[data-active='true'],
  .seg-btn[data-active='true'] {
    background: rgba(17, 108, 169, 0.1);
    color: var(--accent, #116ca9);
    font-weight: 600;
  }

  .tab-label {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
  }

  .tab-num {
    display: inline-block;
    min-width: 5.5ch;
    text-align: left;
    font-variant-numeric: tabular-nums;
  }

  .unlock-cold {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding: 18px 16px;
    border-radius: 14px;
    background: rgba(255, 255, 255, 0.72);
    border: 1px solid rgba(15, 23, 29, 0.08);
  }

  .unlock-cold h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--ink, #0f171d);
  }

  .unlock-cold p {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--muted, #516370);
  }

  .primary-small-btn {
    height: 34px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid transparent;
    background: var(--ink, #0f171d);
    color: #ffffff;
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 160ms ease;
  }

  .primary-small-btn:active {
    transform: scale(0.97);
  }

  .unlock-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .unlock-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 54px;
    padding: 8px 10px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.68);
    border: 1px solid transparent;
    transition: background-color 140ms ease, border-color 140ms ease;
  }

  .u-main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
    font-family: var(--ui, system-ui, sans-serif);
  }

  .u-word-line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 7px;
  }

  .u-word {
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 17px;
    font-weight: 600;
    color: var(--ink, #0f171d);
  }

  .u-reading {
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 12.5px;
    color: var(--accent, #116ca9);
    visibility: visible;
  }

  .unlock-list[data-hide-readings='true'] .u-reading {
    visibility: hidden;
  }

  .u-lvl {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--muted, #516370);
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(15, 23, 29, 0.06);
  }

  .u-meaning {
    font-size: 12.5px;
    color: var(--muted, #516370);
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .enroll-pill {
    flex: 0 0 auto;
    height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid rgba(216, 151, 11, 0.42);
    background: rgba(216, 151, 11, 0.12);
    color: #8a5e00;
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: transform 160ms var(--ease-out), background-color 140ms ease;
  }

  .enroll-pill:active {
    transform: scale(0.96);
  }

  /* Loading skeletons matching exact row height */
  .skeleton-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .skeleton-row {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 7px;
    height: 54px;
    padding: 8px 10px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.56);
  }

  .sk-line {
    border-radius: 4px;
    background: rgba(15, 23, 29, 0.08);
  }

  .sk-w1 {
    width: 42%;
    height: 15px;
  }

  .sk-w2 {
    width: 68%;
    height: 12px;
  }

  @media (hover: hover) and (pointer: fine) {
    .sample-chip:hover {
      border-color: rgba(15, 23, 29, 0.22);
      background: rgba(255, 255, 255, 0.94);
    }

    .mini-toggle:hover {
      border-color: rgba(15, 23, 29, 0.22);
      background: rgba(255, 255, 255, 0.94);
    }

    .add-all-btn:hover:not(:disabled),
    .primary-small-btn:hover {
      background: #1d2b36;
    }

    .k-tok:hover {
      background: rgba(17, 108, 169, 0.14);
    }

    .unlock-row:hover {
      background: rgba(255, 255, 255, 0.94);
      border-color: rgba(15, 23, 29, 0.08);
    }

    .enroll-pill:hover {
      background: rgba(216, 151, 11, 0.22);
    }

    .pop-action-btn:hover {
      border-color: rgba(15, 23, 29, 0.25);
      background: #f3f6f8;
    }
  }

  @media (max-width: 900px) {
    .mobile-switch {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px;
      padding: 3px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.62);
      box-shadow: inset 0 0 0 1px rgba(15, 23, 29, 0.08);
    }

    .reader-grid {
      grid-template-columns: 1fr;
      height: auto;
      min-height: 0;
    }

    .pane {
      min-height: 460px;
      overflow: visible;
    }

    .pane.is-mobile-hidden {
      display: none;
    }

    .lookup-popover {
      position: fixed;
      left: 14px;
      right: 14px;
      bottom: 14px;
      width: auto;
      transform-origin: bottom center;
    }

    .pane-scroll {
      overflow-y: visible;
      padding: 14px 14px 20px;
    }

    .coverage-bar {
      padding: 8px 14px 10px;
    }

    .add-all-btn {
      min-width: 0;
      width: 100%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .lookup-popover {
      transform: none;
      transition: opacity 150ms ease, visibility 150ms linear;
    }

    .sample-chip:active,
    .clear-btn:active:not(:disabled),
    .mini-toggle:active,
    .add-all-btn:active:not(:disabled),
    .primary-small-btn:active,
    .enroll-pill:active,
    .read-pill:active,
    .pop-status-btn:active,
    .pop-action-btn:active {
      transform: none;
    }
  }
</style>
