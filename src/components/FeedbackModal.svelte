<script lang="ts">
  interface Props {
    open?: boolean;
    kanjiId?: string;
    character?: string;
    reading?: string;
    inlineTriggerLabel?: string;
    onClose?: () => void;
  }

  let {
    open = $bindable(false),
    kanjiId = '',
    character = '',
    reading = '',
    inlineTriggerLabel = '',
    onClose,
  }: Props = $props();

  const topics = [
    { id: 'meaning', label: 'Nghĩa tiếng Việt', hint: 'Bạn muốn sửa hoặc bổ sung nghĩa nào?' },
    { id: 'hanviet', label: 'Âm Hán Việt', hint: 'Theo bạn, âm Hán Việt nào phù hợp hơn?' },
    { id: 'level', label: 'Cấp độ', hint: 'Bạn muốn điều chỉnh cấp JLPT, WaniKani hay lớp học nào?' },
    { id: 'vocab', label: 'Từ vựng và ví dụ', hint: 'Nhập từ hoặc ví dụ cần sửa và đề xuất của bạn.' },
    { id: 'other', label: 'Giao diện và khác', hint: 'Bạn gặp vấn đề gì hoặc muốn cải thiện điều gì?' },
  ] as const;
  let dialog: HTMLDialogElement;
  let category = $state<(typeof topics)[number]['id']>('meaning');
  let draftFor: string | undefined;
  let submission = 0;
  $effect(() => {
    if (!open) return;
    if (draftFor !== character) {
      draftFor = character;
      category = character ? 'meaning' : 'other';
      message = '';
    }
    dialog.showModal();
  });
  let message = $state('');
  let website = $state(''); // honeypot
  let submitting = $state(false);
  let status = $state<{ kind: 'ok' | 'err'; text: string } | null>(null);

  function closeModal() {
    if (submitting) return;
    submission++;
    submitting = false;
    dialog.close();
    open = false;
    status = null;
    onClose?.();
  }

  async function submitFeedback(e: SubmitEvent) {
    e.preventDefault();
    if (submitting) return;
    const request = ++submission;
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      status = { kind: 'err', text: 'Vui lòng nhập ít nhất 3 ký tự mô tả góp ý hoặc lỗi.' };
      return;
    }
    submitting = true;
    status = null;
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kanji_id: kanjiId || null,
          character: character || null,
          category,
          message: trimmed,
          page_path: decodeURI(window.location.pathname),
          website,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (request !== submission) return;
      if (!res.ok) {
        status = { kind: 'err', text: data.error || 'Chưa gửi được góp ý. Vui lòng thử lại.' };
      } else {
        status = { kind: 'ok', text: 'Đã gửi góp ý! Cảm ơn bạn đã giúp cải thiện Kanji Explorer.' };
        message = '';
      }
    } catch {
      if (request !== submission) return;
      status = { kind: 'err', text: 'Lỗi mạng khi gửi góp ý.' };
    } finally {
      if (request === submission) submitting = false;
    }
  }
</script>

{#if inlineTriggerLabel}
  <button
    type="button"
    class="secondary-btn"
    onclick={() => {
      open = true;
      status = null;
    }}
  >
    {inlineTriggerLabel}
  </button>
{/if}

<dialog
  bind:this={dialog}
  aria-labelledby="feedback-title"
  oncancel={(e) => { e.preventDefault(); closeModal(); }}
  onclick={(e) => { if (e.target === dialog) closeModal(); }}
>
  <form onsubmit={submitFeedback}>
    <header>
      {#if character}<span class="glyph" lang="ja">{character}</span>{/if}
      <div>
        <h2 id="feedback-title">Góp ý{#if character}<span class="sr-only"> cho chữ {character}</span>{/if}</h2>
        {#if reading}<p>Âm Hán Việt · {reading}</p>{/if}
      </div>
      <button type="button" disabled={submitting} class="close" aria-label="Đóng góp ý" onclick={closeModal}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </header>

    <fieldset disabled={submitting}>
      <legend>Loại góp ý</legend>
      <div class="topics">
        {#each topics as topic}
          <label>
            <input type="radio" name="category" value={topic.id} bind:group={category} onchange={() => status = null} />
            {topic.label}
          </label>
        {/each}
      </div>
    </fieldset>

    <div class="message-label">
      <label for="fb-msg">Nội dung</label>
      <span>{message.length} / 2000</span>
    </div>
    <textarea
      id="fb-msg"
      bind:value={message}
      oninput={() => status = null}
      maxlength="2000"
      placeholder={topics.find(topic => topic.id === category)?.hint}
      disabled={submitting}
      required
    ></textarea>
    <input class="sr-only" type="text" bind:value={website} tabindex="-1" autocomplete="off" aria-hidden="true" />
    {#if status}
      <div class="modal-status {status.kind}" role="status">{status.text}</div>
    {/if}
    <footer>
      <button type="button" class="secondary-btn" disabled={submitting} onclick={closeModal}>Đóng</button>
      <button type="submit" class="primary-btn" disabled={submitting || !message.trim()}>
        {submitting ? 'Đang gửi…' : 'Gửi góp ý'}
      </button>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    width: min(480px, calc(100% - 28px));
    max-height: calc(100dvh - 32px);
    padding: 0;
    margin: auto;
    border: 0;
    border-radius: 20px;
    color: var(--ink);
    background: white;
    box-shadow: 0 24px 72px #102a3933, 0 4px 16px #102a3912;
    overscroll-behavior: contain;
  }
  dialog::backdrop {
    background: rgba(14, 29, 36, .32);
    backdrop-filter: blur(5px);
  }
  form { padding: clamp(18px, 4vw, 26px); }
  header, footer, .message-label { display: flex; align-items: center; }
  header { gap: 13px; padding-bottom: 20px; border-bottom: 1px solid var(--rule); }
  .glyph {
    display: grid;
    place-items: center;
    width: 50px;
    height: 50px;
    border-radius: 13px;
    background: linear-gradient(150deg, #20343f, #0b141a);
    color: white;
    font: 600 29px/1 var(--jp);
  }
  h2 { margin: 0; font: 700 21px/1.25 var(--ui); letter-spacing: -.03em; }
  p { margin: 3px 0 0; color: var(--muted); font-size: 13px; }
  .close {
    display: grid;
    place-items: center;
    margin-left: auto;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    color: #47606c;
    background: #f1f5f6;
  }
  .close:hover { background: #e2ecef; }
  fieldset { margin: 20px 0; border: 0; padding: 0; min-width: 0; }
  legend, .message-label label { padding: 0; font: 700 13px/1.4 var(--ui); }
  .topics { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .topics label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 9px 12px;
    border-radius: 10px;
    border: 1px solid #dce4e8;
    font: 600 12.5px/1.3 var(--ui);
    color: #405764;
    cursor: pointer;
  }
  .topics input { margin: 0; width: 14px; height: 14px; accent-color: var(--teal); }
  .topics label:hover { border-color: #92afb2; }
  .topics label:has(:checked) { background: #eaf6f4; border-color: #55928f; color: var(--teal); }
  .message-label { justify-content: space-between; margin-bottom: 9px; }
  .message-label span { color: var(--muted); font: 500 11px/1 var(--mono); }
  textarea {
    display: block;
    width: 100%;
    min-height: 112px;
    padding: 12px 14px;
    resize: vertical;
    border: 1px solid #d3dfe3;
    border-radius: 12px;
    background: #f8fafb;
    font: 500 14px/1.55 var(--ui);
    color: var(--ink);
  }
  textarea:focus { outline: none; background: white; border-color: #40838a; box-shadow: 0 0 0 3px #1e7a841a; }
  footer { justify-content: flex-end; gap: 10px; margin-top: 20px; }
  footer button { height: 40px; padding-inline: 18px; }
  .primary-btn:disabled { opacity: .55; cursor: not-allowed; }
  @media (max-width: 460px) {
    .topics { display: grid; grid-template-columns: repeat(2, 1fr); }
    .topics label { padding: 9px 7px; font-size: 12px; }
    .topics input { flex: none; }
    textarea { font-size: 16px; }
  }
</style>
