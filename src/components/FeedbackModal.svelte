<script lang="ts">
  interface Props {
    open?: boolean;
    kanjiId?: string;
    character?: string;
    inlineTriggerLabel?: string;
    onClose?: () => void;
  }

  let {
    open = $bindable(false),
    kanjiId = '',
    character = '',
    inlineTriggerLabel = '',
    onClose,
  }: Props = $props();

  let category = $state<'hanviet' | 'meaning' | 'level' | 'vocab' | 'other'>('meaning');
  let message = $state('');
  let website = $state(''); // honeypot
  let submitting = $state(false);
  let status = $state<{ kind: 'ok' | 'err'; text: string } | null>(null);

  function closeModal() {
    open = false;
    status = null;
    onClose?.();
  }

  async function submitFeedback(e: SubmitEvent) {
    e.preventDefault();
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
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kanji_id: kanjiId || null,
          character: character || null,
          category,
          message: trimmed,
          page_path: window.location.pathname,
          website,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        status = { kind: 'err', text: data.error || 'Chưa gửi được góp ý. Vui lòng thử lại.' };
      } else {
        status = { kind: 'ok', text: 'Đã gửi góp ý! Cảm ơn bạn đã giúp cải thiện Kanji Explorer.' };
        message = '';
      }
    } catch {
      status = { kind: 'err', text: 'Lỗi mạng khi gửi góp ý.' };
    } finally {
      submitting = false;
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

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="modal-overlay" onclick={(e) => e.target === e.currentTarget && closeModal()}>
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="Báo lỗi và góp ý">
      <h3>
        Báo lỗi / Góp ý{#if character} · <span lang="ja">{character}</span>{/if}
      </h3>
      <p class="sub">
        Góp ý của bạn sẽ được lưu vào hộp thư quản trị để đối chiếu và cập nhật dữ liệu.
      </p>

      <form onsubmit={submitFeedback}>
        <div class="modal-field">
          <label for="fb-cat">Loại góp ý</label>
          <select id="fb-cat" bind:value={category}>
            <option value="hanviet">Âm Hán Việt</option>
            <option value="meaning">Nghĩa tiếng Việt</option>
            <option value="level">Cấp JLPT / WaniKani / Lớp học</option>
            <option value="vocab">Từ vựng / Ví dụ</option>
            <option value="other">Khác / Giao diện</option>
          </select>
        </div>

        <div class="modal-field">
          <label for="fb-msg">Nội dung chi tiết</label>
          <textarea
            id="fb-msg"
            bind:value={message}
            maxlength="2000"
            placeholder="Ví dụ: Âm Hán Việt hoặc cấp độ nên điều chỉnh..."
            required
          ></textarea>
        </div>

        <input
          type="text"
          bind:value={website}
          tabindex="-1"
          autocomplete="off"
          aria-hidden="true"
          style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0"
        />

        {#if status}
          <div class="modal-status {status.kind}" role="status">{status.text}</div>
        {/if}

        <div class="modal-actions">
          <button type="button" class="secondary-btn" onclick={closeModal}>Đóng</button>
          <button type="submit" class="primary-btn" disabled={submitting}>
            {submitting ? 'Đang gửi...' : 'Gửi góp ý'}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}
