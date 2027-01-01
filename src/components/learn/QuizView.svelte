<script lang="ts">
  import { onDestroy } from 'svelte';
  import WritingPad from './WritingPad.svelte';
  import { getCachedKanjiDetail, loadKanjiDetail } from '@/lib/dataClient';
  import { readingLabel } from '@/lib/format';
  import { getFamiliesForChar } from '@/lib/learn/data';
  import { createNewCard, formatIntervalVi, previewIntervals } from '@/lib/learn/fsrs';
  import { learnProgress } from '@/lib/learn/progress.svelte';
  import { checkReadingAnswer, selectContextWord } from '@/lib/learn/quiz';
  import { STARTER_PACKS } from '@/lib/learn/starters';
  import type { FsrsGrade, PhoneticFamily } from '@/lib/learn/types';
  import { speakJapanese } from '@/lib/speech';
  import type { ComponentMeta, KanjiDetail, KanjiIndexItem } from '@/lib/types';
  import { vocabularyMeaning } from '@/lib/vocabulary';

  interface Props {
    allKanji: KanjiIndexItem[];
    byChar: Map<string, KanjiIndexItem>;
    compMeta: ComponentMeta | null;
    families: PhoneticFamily[];
    onOpenTab: (tab: 'on-tap' | 'mang-luoi' | 'doc', params?: Record<string, string>) => void;
  }

  let { allKanji, byChar, compMeta, families, onOpenTab }: Props = $props();

  let sessionQueue = $state<string[]>([]);
  let sessionCompleted = $state(0);
  let sessionTotal = $state(0);
  let sessionStarted = $state(false);

  let revealed = $state(false);
  let writingOpen = $state(false);
  let retryWritingFor = $state<string | null>(null);
  let readingInput = $state('');
  let checkState = $state<'idle' | 'correct' | 'wrong'>('idle');
  let noteDraft = $state('');
  let noteSaved = $state(false);
  let speaking = $state(false);
  let detailMap = $state.raw<Record<string, KanjiDetail | null>>({});

  let readingInputEl = $state<HTMLInputElement | null>(null);
  let noteSaveTimer = 0;
  let cancelSpeech: (() => void) | null = null;
  let lastLoadedChar = '';

  const isColdStart = $derived(learnProgress.trackedCount === 0);
  const currentChar = $derived(sessionQueue[0] ?? null);
  const currentKanji = $derived(currentChar ? byChar.get(currentChar) ?? null : null);
  const currentCard = $derived(currentChar ? learnProgress.getCard(currentChar) : null);
  const currentDetail = $derived.by(() => {
    if (!currentChar) return null;
    if (Object.hasOwn(detailMap, currentChar)) return detailMap[currentChar];
    return getCachedKanjiDetail(currentChar);
  });
  const detailReady = $derived(
    Boolean(currentChar && (Object.hasOwn(detailMap, currentChar) || getCachedKanjiDetail(currentChar) !== null)),
  );

  const quizItem = $derived(
    currentKanji ? selectContextWord(currentKanji, currentDetail, learnProgress.knownSet) : null,
  );

  const intervals = $derived(previewIntervals(currentCard ?? createNewCard()));
  const charFamilies = $derived(currentChar ? getFamiliesForChar(currentChar, families) : []);
  const primaryFamily = $derived(charFamilies[0] ?? null);

  const progressRatio = $derived(
    sessionTotal > 0 ? Math.min(1, sessionCompleted / sessionTotal) : 0,
  );

  const displayIndex = $derived(
    sessionTotal > 0 ? Math.min(sessionTotal, sessionCompleted + 1) : 0,
  );

  const knownCount = $derived(learnProgress.knownSet.size);

  const nextUnseenBatch = $derived.by(() => {
    const n5 = allKanji.filter(
      (k) => k.l === 5 && learnProgress.getStatus(k.k) === 'unseen',
    );
    if (n5.length >= 10) return { chars: n5.slice(0, 10).map((k) => k.k), isN5: true };
    const others = allKanji
      .filter((k) => k.l !== 5 && learnProgress.getStatus(k.k) === 'unseen')
      .sort((a, b) => b.l - a.l);
    const combined = [...n5, ...others].slice(0, 10).map((k) => k.k);
    return { chars: combined, isN5: n5.length === combined.length && combined.length > 0 };
  });

  // Sync due queue on first entry when user already has tracked kanji.
  $effect(() => {
    if (!learnProgress.initialized) return;
    if (isColdStart) {
      sessionStarted = false;
      sessionQueue = [];
      sessionCompleted = 0;
      sessionTotal = 0;
      return;
    }
    if (!sessionStarted) {
      const due = learnProgress.dueChars.filter((ch) => byChar.has(ch));
      sessionQueue = due;
      sessionCompleted = 0;
      sessionTotal = due.length;
      sessionStarted = true;
      syncNoteForChar(due[0] ?? null);
    }
  });

  // Ensure current and next kanji details are loaded smoothly.
  $effect(() => {
    const ch = currentChar;
    const nextCh = sessionQueue[1] ?? null;
    if (ch && ch !== lastLoadedChar) {
      lastLoadedChar = ch;
      stopSpeech();
      ensureDetail(ch);
      if (nextCh) ensureDetail(nextCh);
    } else if (!ch) {
      lastLoadedChar = '';
    }
  });

  onDestroy(() => {
    stopSpeech();
    if (noteSaveTimer) window.clearTimeout(noteSaveTimer);
  });

  function stopSpeech() {
    if (cancelSpeech) {
      const stop = cancelSpeech;
      cancelSpeech = null;
      stop();
    }
    speaking = false;
  }

  function playWord(text: string) {
    if (!text) return;
    stopSpeech();
    speaking = true;
    cancelSpeech = speakJapanese(text, () => {
      speaking = false;
      cancelSpeech = null;
    });
  }

  function ensureDetail(ch: string) {
    const cached = getCachedKanjiDetail(ch);
    if (cached) {
      if (!Object.hasOwn(detailMap, ch)) {
        detailMap = { ...detailMap, [ch]: cached };
      }
      return;
    }
    loadKanjiDetail(ch)
      .then((d) => {
        detailMap = { ...detailMap, [ch]: d };
      })
      .catch(() => {
        detailMap = { ...detailMap, [ch]: null };
      });
  }

  function syncNoteForChar(ch: string | null) {
    noteDraft = ch ? (learnProgress.getCard(ch)?.note ?? '') : '';
    noteSaved = false;
  }

  function startSessionWith(chars: string[]) {
    stopSpeech();
    const valid = chars.filter((ch) => byChar.has(ch));
    sessionQueue = valid;
    sessionCompleted = 0;
    sessionTotal = valid.length;
    sessionStarted = true;
    revealed = false;
    writingOpen = false;
    retryWritingFor = null;
    readingInput = '';
    checkState = 'idle';
    syncNoteForChar(valid[0] ?? null);
  }

  function handleEnrollPack(chars: string) {
    const list = [...chars];
    learnProgress.enrollMany(list);
    startSessionWith(list);
  }

  function handleEnrollMore() {
    const batch = nextUnseenBatch.chars;
    if (!batch.length) return;
    learnProgress.enrollMany(batch);
    startSessionWith(batch);
  }

  function handleRevealOrCheck() {
    if (!quizItem) return;
    if (!revealed) {
      if (readingInput.trim()) {
        checkState = checkReadingAnswer(readingInput, quizItem) ? 'correct' : 'wrong';
      } else {
        checkState = 'idle';
      }
      revealed = true;
      readingInputEl?.blur();
    } else if (readingInput.trim()) {
      checkState = checkReadingAnswer(readingInput, quizItem) ? 'correct' : 'wrong';
    }
  }

  function handleInputKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRevealOrCheck();
    }
  }

  function saveNote() {
    if (!currentChar) return;
    learnProgress.setNote(currentChar, noteDraft);
    noteSaved = true;
    if (noteSaveTimer) window.clearTimeout(noteSaveTimer);
    noteSaveTimer = window.setTimeout(() => {
      noteSaved = false;
      noteSaveTimer = 0;
    }, 1500);
  }

  function advanceAfterGrade(char: string, requeue: boolean) {
    const rest = sessionQueue.slice(1);
    if (requeue) {
      sessionQueue = [...rest, char];
    } else {
      sessionQueue = rest;
      sessionCompleted += 1;
    }
    revealed = false;
    writingOpen = false;
    retryWritingFor = null;
    readingInput = '';
    checkState = 'idle';
    syncNoteForChar(sessionQueue[0] ?? null);
  }

  function handleGrade(grade: FsrsGrade) {
    if (!currentChar || !revealed) return;
    const ch = currentChar;
    // Record FSRS review immediately regardless of optional retry writing.
    learnProgress.submitReview(ch, grade);

    if (grade === 1) {
      if (currentDetail?.paths?.length) {
        retryWritingFor = ch;
        writingOpen = true;
        return;
      }
      advanceAfterGrade(ch, true);
      return;
    }

    advanceAfterGrade(ch, false);
  }

  function handleWritingDoneOrSkip() {
    if (retryWritingFor && retryWritingFor === currentChar) {
      advanceAfterGrade(retryWritingFor, true);
    } else {
      writingOpen = false;
    }
  }

  function toggleWriting() {
    if (retryWritingFor) {
      // Closing mandatory/optional retry writing skips straight to next card.
      advanceAfterGrade(retryWritingFor, true);
      return;
    }
    writingOpen = !writingOpen;
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isColdStart || !currentChar || writingOpen) return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (e.code === 'Space' && !revealed) {
      e.preventDefault();
      handleRevealOrCheck();
      return;
    }

    if (revealed && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
      e.preventDefault();
      handleGrade(Number(e.key) as FsrsGrade);
    }
  }

  function familyVisual(fam: PhoneticFamily): { kind: 'text' | 'img'; value: string } {
    const label = compMeta?.labels[fam.id]?.[0];
    if (label) return { kind: 'text', value: label };
    const img = compMeta?.images[fam.id];
    if (img) return { kind: 'img', value: img };
    return { kind: 'text', value: fam.members[0] ?? '' };
  }

  const gradeOptions: { grade: FsrsGrade; label: string; tone: string }[] = [
    { grade: 1, label: 'Quên', tone: 'again' },
    { grade: 2, label: 'Khó', tone: 'hard' },
    { grade: 3, label: 'Nhớ tốt', tone: 'good' },
    { grade: 4, label: 'Quá dễ', tone: 'easy' },
  ];
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="quiz-shell">
  {#if isColdStart}
    <section class="plinth cold-start" aria-labelledby="cold-start-title">
      <div class="cold-head">
        <h2 id="cold-start-title">Bắt đầu ôn tập từ bộ chữ ngắn</h2>
        <p>Chọn 10 chữ đầu tiên để mở phiên ôn ngay — không cần đăng ký, tiến độ lưu trên thiết bị của bạn.</p>
      </div>

      <div class="pack-grid">
        {#each STARTER_PACKS as pack (pack.id)}
          <button
            type="button"
            class="pack-card"
            data-testid={`starter-pack-${pack.id}`}
            onclick={() => handleEnrollPack(pack.chars)}
          >
            <div class="pack-chars" lang="ja" aria-hidden="true">
              {#each [...pack.chars].slice(0, 6) as ch, idx (idx)}
                <span>{ch}</span>
              {/each}
            </div>
            <div class="pack-copy">
              <strong>{pack.title}</strong>
              <span>{pack.subtitle}</span>
            </div>
          </button>
        {/each}
      </div>

      <div class="cold-foot">
        <button type="button" class="link-btn" onclick={() => onOpenTab('doc')}>
          Hoặc dán đoạn văn để học →
        </button>
      </div>
    </section>
  {:else if !currentChar || !currentKanji || !quizItem}
    <section class="plinth done-card" aria-labelledby="done-title">
      <h2 id="done-title">
        {sessionCompleted > 0 ? 'Hôm nay bạn đã ôn xong!' : 'Không còn chữ đến hạn ôn'}
      </h2>
      <p class="done-sub">
        {sessionCompleted > 0
          ? 'Bạn đã hoàn thành toàn bộ thẻ trong phiên ôn này.'
          : 'Tất cả chữ bạn đang theo dõi đều đã được lên lịch cho lần ôn tiếp theo.'}
      </p>

      <div class="done-stats">
        <div class="stat-box">
          <span class="stat-val">{sessionCompleted}</span>
          <span class="stat-lbl">Đã ôn phiên này</span>
        </div>
        <div class="stat-box">
          <span class="stat-val">{learnProgress.trackedCount}</span>
          <span class="stat-lbl">Đang theo dõi</span>
        </div>
        <div class="stat-box">
          <span class="stat-val">{knownCount}</span>
          <span class="stat-lbl">Đã thuộc</span>
        </div>
      </div>

      <div class="done-actions">
        {#if nextUnseenBatch.chars.length > 0}
          <button type="button" class="primary-btn" onclick={handleEnrollMore}>
            {nextUnseenBatch.isN5
              ? `Học thêm ${nextUnseenBatch.chars.length} chữ N5`
              : `Học thêm ${nextUnseenBatch.chars.length} chữ mới`}
          </button>
        {/if}
        <button type="button" class="ghost-btn" onclick={() => onOpenTab('doc')}>
          Xem từ vựng mở khóa →
        </button>
      </div>
    </section>
  {:else}
    <article class="plinth quiz-card" data-testid="quiz-card">
      <!-- Top progress & action bar -->
      <header class="card-top">
        <div class="progress-wrap">
          <div class="progress-track" aria-hidden="true">
            <div class="progress-fill" style:transform={`scaleX(${progressRatio})`}></div>
          </div>
          <span class="counter" data-testid="quiz-counter">
            {displayIndex} / {sessionTotal}
          </span>
        </div>

        <div class="top-tools">
          <button
            type="button"
            class="tool-btn"
            class:is-speaking={speaking}
            aria-label="Nghe phát âm"
            onclick={() => playWord(quizItem.reading || quizItem.word)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
            </svg>
            <span class="tool-lbl">Nghe</span>
          </button>

          <button
            type="button"
            class="tool-btn"
            aria-pressed={writingOpen}
            data-active={writingOpen}
            data-testid="quiz-writing-toggle"
            onclick={toggleWriting}
          >
            Luyện viết
          </button>

          <button
            type="button"
            class="tool-btn"
            onclick={() => onOpenTab('mang-luoi', { k: currentChar })}
          >
            So sánh
          </button>
        </div>
      </header>

      <!-- Reserved middle prompt slot: zero jump between contextual word & WritingPad -->
      <div class="prompt-zone">
        {#if writingOpen}
          <div class="writing-slot">
            <div class="writing-banner" data-visible={retryWritingFor === currentChar}>
              Viết lại 1 lần cho nhớ nét (hoặc Bỏ qua)
            </div>
            <WritingPad
              char={currentChar}
              paths={currentDetail?.paths ?? []}
              onComplete={handleWritingDoneOrSkip}
              onSkip={handleWritingDoneOrSkip}
            />
          </div>
        {:else}
          <div class="prompt-word-mode">
            <div class="meta-badges">
              {#if currentKanji.l >= 1 && currentKanji.l <= 5}
                <span class="badge badge-jlpt" data-level={currentKanji.l}>N{currentKanji.l}</span>
              {/if}
              {#if quizItem.tag}
                <span class="badge badge-tag">{quizItem.tag}</span>
              {/if}
              {#if detailReady && quizItem.isStandalone}
                <span class="badge badge-tag">Chữ đơn</span>
              {/if}
            </div>

            <div class="word-display" lang="ja">
              {#each [...quizItem.word] as ch, idx (idx)}
                <span class:target-glyph={ch === currentChar}>{ch}</span>
              {/each}
            </div>

            <div class="input-row">
              <input
                bind:this={readingInputEl}
                type="text"
                class="reading-input"
                bind:value={readingInput}
                placeholder="Gõ hiragana hoặc romaji (tuỳ chọn)..."
                autocomplete="off"
                spellcheck="false"
                enterkeyhint="done"
                aria-label="Nhập cách đọc"
                onkeydown={handleInputKeydown}
              />
              <button
                type="button"
                class="check-btn"
                onclick={handleRevealOrCheck}
              >
                <span class="btn-labels">
                  <span data-hidden={!readingInput.trim()}>Kiểm tra</span>
                  <span data-hidden={!!readingInput.trim()}>Hiện đáp án</span>
                </span>
              </button>
            </div>

            <div
              class="feedback-line"
              data-state={checkState}
              aria-live="polite"
            >
              {#if checkState === 'correct'}
                Chính xác!
              {:else if checkState === 'wrong'}
                Chưa đúng — xem đáp án bên dưới
              {/if}
            </div>
          </div>
        {/if}
      </div>

      <!-- Fixed-height reveal zone: grid-stacked so height never collapses or jumps -->
      <div class="reveal-zone" data-testid="quiz-reveal-zone" data-revealed={revealed}>
        <div class="reveal-pre" aria-hidden={revealed}>
          <button
            type="button"
            class="primary-btn reveal-btn"
            data-testid="quiz-reveal-btn"
            tabindex={revealed ? -1 : 0}
            onclick={handleRevealOrCheck}
          >
            Hiện đáp án <kbd>Space</kbd>
          </button>
        </div>

        <div class="reveal-post" aria-hidden={!revealed}>
          <div class="answer-grid">
            <div class="answer-main">
              <button
                type="button"
                class="answer-reading"
                lang="ja"
                tabindex={revealed ? 0 : -1}
                onclick={() => playWord(quizItem.reading || quizItem.word)}
              >
                {quizItem.reading || currentKanji.o[0] || currentKanji.u[0] || '—'}
              </button>
              <div class="answer-meaning">
                {vocabularyMeaning(quizItem.meaning) || currentKanji.vi[0] || currentKanji.en[0] || '—'}
              </div>
            </div>

            <div class="answer-meta">
              <div class="hanviet-pill">
                <span class="hv-lbl">Hán Việt</span>
                <strong>{readingLabel(currentKanji)}</strong>
              </div>
              {#if primaryFamily}
                {@const visual = familyVisual(primaryFamily)}
                <div class="family-cue">
                  <span class="cue-lbl">Họ âm On:</span>
                  {#if visual.kind === 'img'}
                    <img class="fam-img" src={visual.value} alt="" width="16" height="16" />
                  {:else}
                    <span class="fam-sym" lang="ja">{visual.value}</span>
                  {/if}
                  <span class="fam-arrow">→</span>
                  <strong lang="ja">{primaryFamily.on}</strong>
                  <span class="fam-count">({primaryFamily.matchCount}/{primaryFamily.totalCount})</span>
                </div>
              {/if}
            </div>
          </div>

          <div class="note-row">
            <input
              type="text"
              class="note-input"
              maxlength="240"
              bind:value={noteDraft}
              tabindex={revealed ? 0 : -1}
              placeholder="Thêm mẹo nhớ của riêng bạn..."
              aria-label="Mẹo nhớ cá nhân"
              onblur={saveNote}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveNote();
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }}
            />
            <span class="note-saved" data-visible={noteSaved}>Đã lưu</span>
          </div>

          <div class="grade-row" role="group" aria-label="Đánh giá mức độ nhớ">
            {#each gradeOptions as opt (opt.grade)}
              <button
                type="button"
                class="grade-btn"
                data-tone={opt.tone}
                data-testid={`quiz-grade-${opt.grade}`}
                tabindex={revealed ? 0 : -1}
                onclick={() => handleGrade(opt.grade)}
              >
                <span class="grade-head">
                  <kbd class="grade-key">{opt.grade}</kbd>
                  <span class="grade-name">{opt.label}</span>
                </span>
                <span class="grade-interval">{formatIntervalVi(intervals[opt.grade])}</span>
              </button>
            {/each}
          </div>
        </div>
      </div>
    </article>
  {/if}
</div>

<style>
  .quiz-shell {
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    padding: 8px 0 28px;
  }

  .plinth {
    width: min(100%, 680px);
    background: var(
      --glass,
      linear-gradient(128deg, rgba(255, 255, 255, 0.84), rgba(255, 255, 255, 0.56))
    );
    border-radius: 22px;
    box-shadow:
      var(--rim, inset 0 0 0 1px rgba(255, 255, 255, 0.92)),
      var(--shadow, 0 18px 42px -18px rgba(22, 48, 66, 0.22), 0 3px 10px rgba(16, 40, 56, 0.06));
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    padding: 22px 24px 24px;
  }

  /* Cold start */
  .cold-start {
    width: min(100%, 720px);
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 30px 28px 26px;
  }

  .cold-head h2 {
    margin: 0 0 6px;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink, #0f171d);
  }

  .cold-head p {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--muted, #516370);
    max-width: 58ch;
  }

  .pack-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 10px;
  }

  .pack-card {
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    padding: 14px 16px;
    border-radius: 14px;
    border: 1px solid rgba(15, 23, 29, 0.09);
    background: rgba(255, 255, 255, 0.72);
    color: var(--ink, #0f171d);
    text-align: left;
    font-family: var(--ui, system-ui, sans-serif);
    cursor: pointer;
    transition:
      transform 160ms var(--ease-out),
      border-color 160ms ease,
      background-color 160ms ease;
  }

  .pack-card:active {
    transform: scale(0.985);
  }

  .pack-chars {
    flex: 0 0 116px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 19px;
    font-weight: 500;
    line-height: 1.3;
    text-align: center;
    color: var(--teal, #21545c);
    padding: 6px;
    border-radius: 10px;
    background: rgba(17, 108, 169, 0.06);
  }

  .pack-copy {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .pack-copy strong {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink, #0f171d);
  }

  .pack-copy span {
    font-size: 13px;
    line-height: 1.45;
    color: var(--muted, #516370);
  }

  .cold-foot {
    display: flex;
    justify-content: flex-end;
  }

  .link-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--accent, #116ca9);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 13.5px;
    font-weight: 600;
    padding: 6px 8px;
    border-radius: 8px;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 160ms ease;
  }

  .link-btn:active {
    transform: scale(0.97);
  }

  /* Done card */
  .done-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 18px;
    padding: 38px 28px 34px;
  }

  .done-card h2 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .done-sub {
    margin: 0;
    font-size: 14px;
    color: var(--muted, #516370);
    max-width: 46ch;
  }

  .done-stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    width: min(100%, 460px);
  }

  .stat-box {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px 10px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.72);
    border: 1px solid rgba(15, 23, 29, 0.08);
  }

  .stat-val {
    font-size: 24px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--ink, #0f171d);
  }

  .stat-lbl {
    font-size: 12px;
    color: var(--muted, #516370);
  }

  .done-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 4px;
  }

  /* Active quiz card */
  .quiz-card {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
  }

  .progress-wrap {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1 1 180px;
    min-width: 0;
  }

  .progress-track {
    position: relative;
    flex: 1 1 auto;
    height: 2px;
    border-radius: 999px;
    background: rgba(15, 23, 29, 0.12);
    overflow: hidden;
  }

  .progress-fill {
    position: absolute;
    inset: 0;
    background: var(--accent, #116ca9);
    transform-origin: left center;
    transition: transform 200ms var(--ease-out);
  }

  .counter {
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--muted, #516370);
    min-width: 7ch;
    text-align: left;
    white-space: nowrap;
  }

  .top-tools {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid rgba(15, 23, 29, 0.1);
    background: rgba(255, 255, 255, 0.68);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition:
      transform 160ms var(--ease-out),
      background-color 160ms ease,
      border-color 160ms ease,
      color 160ms ease;
  }

  .tool-btn:active {
    transform: scale(0.97);
  }

  .tool-btn[data-active='true'],
  .tool-btn.is-speaking {
    background: rgba(17, 108, 169, 0.11);
    border-color: rgba(17, 108, 169, 0.34);
    color: var(--accent, #116ca9);
  }

  /* Middle prompt slot: constant min-height keeps WritingPad toggle shift-free */
  .prompt-zone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 344px;
    padding: 8px 0;
  }

  .writing-slot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: 100%;
  }

  .writing-banner {
    height: 22px;
    line-height: 22px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--accent, #116ca9);
    visibility: hidden;
    text-align: center;
  }

  .writing-banner[data-visible='true'] {
    visibility: visible;
  }

  .prompt-word-mode {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100%;
    gap: 14px;
  }

  .meta-badges {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 24px;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 9px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.01em;
  }

  .badge-jlpt {
    background: rgba(104, 174, 53, 0.14);
    color: #3d7516;
  }

  .badge-jlpt[data-level='4'] {
    background: rgba(0, 169, 147, 0.13);
    color: #007566;
  }

  .badge-jlpt[data-level='3'] {
    background: rgba(41, 121, 235, 0.12);
    color: #1c5bb8;
  }

  .badge-jlpt[data-level='2'] {
    background: rgba(216, 151, 11, 0.15);
    color: #936400;
  }

  .badge-jlpt[data-level='1'] {
    background: rgba(236, 89, 53, 0.14);
    color: #b53618;
  }

  .badge-tag {
    background: rgba(15, 23, 29, 0.06);
    color: var(--muted, #516370);
  }

  .word-display {
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: clamp(36px, 6vw, 48px);
    font-weight: 500;
    line-height: 1.25;
    letter-spacing: 0.02em;
    color: var(--ink, #0f171d);
    text-align: center;
    min-height: 60px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
  }

  .target-glyph {
    color: var(--accent, #116ca9);
  }

  .input-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: min(100%, 440px);
    margin-top: 4px;
  }

  .reading-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 40px;
    padding: 0 13px;
    border-radius: 10px;
    border: 1px solid rgba(15, 23, 29, 0.14);
    background: rgba(255, 255, 255, 0.88);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 14px;
    outline: none;
    transition: border-color 160ms ease, box-shadow 160ms ease;
  }

  .reading-input:focus {
    border-color: var(--accent, #116ca9);
    box-shadow: 0 0 0 3px rgba(17, 108, 169, 0.14);
  }

  .check-btn {
    flex: 0 0 auto;
    height: 40px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid rgba(15, 23, 29, 0.12);
    background: rgba(255, 255, 255, 0.86);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition:
      transform 160ms var(--ease-out),
      background-color 160ms ease,
      border-color 160ms ease;
  }

  .check-btn:active {
    transform: scale(0.97);
  }

  /* Widest-label button stacking */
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

  .feedback-line {
    height: 24px;
    line-height: 24px;
    font-size: 13px;
    font-weight: 600;
    text-align: center;
  }

  .feedback-line[data-state='correct'] {
    color: #2f7d22;
  }

  .feedback-line[data-state='wrong'] {
    color: #b4432a;
  }

  /* Reveal zone: stacked grid keeps exact height pre- and post-reveal */
  .reveal-zone {
    display: grid;
    min-height: 204px;
    border-top: 1px solid var(--rule, rgba(15, 23, 29, 0.1));
    padding-top: 16px;
  }

  .reveal-pre,
  .reveal-post {
    grid-area: 1 / 1;
  }

  .reveal-pre {
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 1;
    visibility: visible;
  }

  .reveal-zone[data-revealed='true'] .reveal-pre {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }

  .reveal-post {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 12px;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }

  .reveal-zone[data-revealed='true'] .reveal-post {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
  }

  .primary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 42px;
    padding: 0 22px;
    border-radius: 12px;
    border: 1px solid transparent;
    background: var(--ink, #0f171d);
    color: #ffffff;
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 160ms ease;
  }

  .primary-btn:active {
    transform: scale(0.97);
  }

  .ghost-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 42px;
    padding: 0 18px;
    border-radius: 12px;
    border: 1px solid rgba(15, 23, 29, 0.14);
    background: rgba(255, 255, 255, 0.78);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 160ms ease, border-color 160ms ease;
  }

  .ghost-btn:active {
    transform: scale(0.97);
  }

  .reveal-btn kbd {
    font-family: var(--mono, monospace);
    font-size: 11px;
    font-weight: 500;
    padding: 2px 6px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.18);
    color: rgba(255, 255, 255, 0.92);
  }

  .answer-grid {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
  }

  .answer-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .answer-reading {
    align-self: flex-start;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--accent, #116ca9);
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-size: 22px;
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
    text-align: left;
  }

  .answer-meaning {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink, #0f171d);
    line-height: 1.4;
  }

  .answer-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 5px;
    font-size: 12.5px;
  }

  .hanviet-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 29, 0.05);
    color: var(--ink, #0f171d);
  }

  .hv-lbl {
    color: var(--muted, #516370);
    font-size: 11.5px;
  }

  .family-cue {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--muted, #516370);
    font-variant-numeric: tabular-nums;
  }

  .fam-img {
    display: inline-block;
    width: 16px;
    height: 16px;
    object-fit: contain;
  }

  .fam-sym {
    font-family: var(--jp, 'Noto Sans JP', sans-serif);
    font-weight: 600;
    color: var(--ink, #0f171d);
  }

  .family-cue strong {
    color: var(--teal, #21545c);
    font-weight: 600;
  }

  .note-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .note-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 34px;
    padding: 0 11px;
    border-radius: 9px;
    border: 1px solid rgba(15, 23, 29, 0.11);
    background: rgba(255, 255, 255, 0.72);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    font-size: 12.5px;
    outline: none;
    transition: border-color 160ms ease, box-shadow 160ms ease;
  }

  .note-input:focus {
    border-color: rgba(17, 108, 169, 0.55);
    box-shadow: 0 0 0 2px rgba(17, 108, 169, 0.12);
    background: #ffffff;
  }

  .note-saved {
    flex: 0 0 46px;
    font-size: 11.5px;
    font-weight: 600;
    color: #2f7d22;
    visibility: hidden;
    text-align: right;
  }

  .note-saved[data-visible='true'] {
    visibility: visible;
  }

  .grade-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .grade-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-height: 58px;
    padding: 8px 6px;
    border-radius: 12px;
    border: 1px solid transparent;
    background: rgba(255, 255, 255, 0.8);
    box-shadow: inset 0 0 0 1px rgba(15, 23, 29, 0.09);
    color: var(--ink, #0f171d);
    font-family: var(--ui, system-ui, sans-serif);
    cursor: pointer;
    transition:
      transform 160ms var(--ease-out),
      background-color 140ms ease,
      border-color 140ms ease;
  }

  .grade-btn:active {
    transform: scale(0.97);
  }

  .grade-head {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .grade-key {
    font-family: var(--mono, monospace);
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(15, 23, 29, 0.07);
    color: var(--muted, #516370);
  }

  .grade-name {
    font-size: 13.5px;
    font-weight: 600;
  }

  .grade-interval {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted, #516370);
  }

  .grade-btn[data-tone='again'] .grade-name {
    color: #b4432a;
  }

  .grade-btn[data-tone='hard'] .grade-name {
    color: #936400;
  }

  .grade-btn[data-tone='good'] .grade-name {
    color: var(--accent, #116ca9);
  }

  .grade-btn[data-tone='easy'] .grade-name {
    color: #2f7d22;
  }

  @media (hover: hover) and (pointer: fine) {
    .pack-card:hover {
      border-color: rgba(17, 108, 169, 0.34);
      background: rgba(255, 255, 255, 0.94);
    }

    .link-btn:hover {
      background: rgba(17, 108, 169, 0.08);
    }

    .tool-btn:hover {
      border-color: rgba(15, 23, 29, 0.22);
      background: rgba(255, 255, 255, 0.96);
    }

    .check-btn:hover,
    .ghost-btn:hover {
      border-color: rgba(15, 23, 29, 0.24);
      background: #ffffff;
    }

    .primary-btn:hover {
      background: #1d2b36;
    }

    .grade-btn[data-tone='again']:hover {
      background: rgba(236, 89, 53, 0.09);
      border-color: rgba(236, 89, 53, 0.38);
    }

    .grade-btn[data-tone='hard']:hover {
      background: rgba(216, 151, 11, 0.1);
      border-color: rgba(216, 151, 11, 0.4);
    }

    .grade-btn[data-tone='good']:hover {
      background: rgba(17, 108, 169, 0.09);
      border-color: rgba(17, 108, 169, 0.38);
    }

    .grade-btn[data-tone='easy']:hover {
      background: rgba(104, 174, 53, 0.11);
      border-color: rgba(104, 174, 53, 0.4);
    }
  }

  @media (max-width: 560px) {
    .plinth {
      padding: 14px 14px 14px;
      border-radius: 18px;
    }

    .quiz-card {
      gap: 10px;
    }

    .cold-start {
      padding: 20px 16px;
    }

    .pack-card {
      flex-direction: column;
      align-items: flex-start;
      gap: 10px;
    }

    .pack-chars {
      flex: none;
      width: auto;
      grid-template-columns: repeat(6, 1fr);
      gap: 6px;
      padding: 6px 10px;
    }

    .tool-lbl {
      display: none;
    }

    .answer-meta {
      align-items: flex-start;
    }

    .input-row {
      flex-direction: column;
      align-items: stretch;
    }

    .prompt-zone {
      min-height: 274px;
      padding: 4px 0;
    }

    .reveal-zone {
      min-height: 214px;
    }

    .grade-btn {
      min-height: 50px;
      padding: 6px 4px;
    }
  }

  @media (max-width: 520px) {
    .grade-row {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .progress-fill {
      transition: opacity 150ms ease;
    }

    .pack-card:active,
    .link-btn:active,
    .tool-btn:active,
    .check-btn:active,
    .primary-btn:active,
    .ghost-btn:active,
    .grade-btn:active {
      transform: none;
    }
  }
</style>
