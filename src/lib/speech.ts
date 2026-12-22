let activeTimer = 0;
let activeFinish: (() => void) | null = null;

/**
 * Pronounce Japanese text using the browser Web Speech API.
 * Returns a cancel function that stops playback and clears the active timer.
 */
export function speakJapanese(text: string, onDone?: () => void): () => void {
  const cleaned = text.replace(/[.-]/g, '').trim();
  if (!cleaned) {
    onDone?.();
    return () => {};
  }

  // Cancel any previous utterance / timer first
  if (activeFinish) {
    const prev = activeFinish;
    activeFinish = null;
    prev();
  }
  window.clearTimeout(activeTimer);
  activeTimer = 0;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(activeTimer);
    activeTimer = 0;
    if (activeFinish === finish) activeFinish = null;
    onDone?.();
  };
  activeFinish = finish;

  const cancel = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancellation errors
      }
    }
    finish();
  };

  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    activeTimer = window.setTimeout(finish, 500);
    return cancel;
  }

  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(cleaned);
    u.lang = 'ja-JP';
    u.rate = 0.92;
    const voices = window.speechSynthesis.getVoices?.() || [];
    const jaVoice = voices.find((v) => v.lang?.toLowerCase().startsWith('ja'));
    if (jaVoice) u.voice = jaVoice;
    u.onend = finish;
    u.onerror = finish;
    activeTimer = window.setTimeout(finish, 2600);
    window.speechSynthesis.speak(u);
  } catch {
    activeTimer = window.setTimeout(finish, 500);
  }

  return cancel;
}
