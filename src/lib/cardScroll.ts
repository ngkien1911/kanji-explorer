/** Control only vertical, single-finger swipes between mobile study cards. */
export function setupCardScroll(detail: HTMLElement) {
  const root = document.documentElement;
  const enabled = matchMedia('(max-width: 900px) and (prefers-reduced-motion: no-preference)');
  let frame = 0;
  let drag: { x: number; y: number; start: number; stops: number[]; active: boolean; inner: HTMLElement | null } | null = null;

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    drag = null;
  }

  // Hand snapping back to the browser only on a change of input mode.
  // Re-enabling it mid-card would force a second jump on short screens.
  function release() {
    stop();
    root.classList.remove('card-scrolling');
  }

  function stops() {
    const max = root.scrollHeight - root.clientHeight;
    const points = [0];
    for (const card of detail.querySelectorAll<HTMLElement>(':scope > .seo-card')) {
      const rect = card.getBoundingClientRect();
      const top = rect.top + scrollY - 10;
      if (!card.classList.contains('seo-hero')) points.push(Math.min(max, top));
      // Long readings must remain reachable on small screens.
      if (rect.bottom + scrollY - points[points.length - 1] > innerHeight) {
        points.push(Math.min(max, rect.bottom + scrollY - innerHeight + 10));
      }
    }
    points.push(max);
    return [...new Set(points)];
  }

  function settle(target: number) {
    const from = scrollY;
    const distance = target - from;
    const duration = Math.min(680, 340 + Math.abs(distance) * 0.65);
    const start = performance.now();
    function step(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      // Start in motion and decelerate to zero at the card boundary.
      window.scrollTo(0, from + distance * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(step);
      else stop();
    }
    frame = requestAnimationFrame(step);
  }

  document.addEventListener('touchstart', event => {
    if (!enabled.matches || event.touches.length !== 1 || !(event.target instanceof Element)
      || !event.target.closest('.kanji-detail, .seo-header, .seo-footer')
      || event.target.closest('dialog, [role="dialog"]')) {
      stop();
      return;
    }
    cancelAnimationFrame(frame);
    frame = 0;
    const touch = event.touches[0];
    const inner = event.target.closest<HTMLElement>('.seo-comp-panel, .seo-kanji-grid, .seo-word-item');
    drag = { x: touch.clientX, y: touch.clientY, start: scrollY, stops: stops(), active: false, inner };
  }, { passive: true });

  document.addEventListener('touchmove', event => {
    if (!drag) return;
    const touch = event.touches[0];
    const dy = drag.y - touch.clientY;
    if (!drag.active) {
      const inner = drag.inner;
      if (Math.abs(touch.clientX - drag.x) > Math.abs(dy)
        || (inner && (dy > 0 ? inner.scrollTop + inner.clientHeight < inner.scrollHeight - 1 : inner.scrollTop > 0))) {
        stop();
        return;
      }
      drag.active = true;
      root.classList.add('card-scrolling');
    }
    if (!event.cancelable) return stop();
    event.preventDefault();
    window.scrollTo(0, drag.start + dy);
  }, { passive: false });

  document.addEventListener('touchend', () => {
    if (!drag?.active) return stop();
    const { start, stops } = drag;
    drag = null;
    const dy = scrollY - start;
    const nearest = (y: number) => stops.reduce((a, b) => Math.abs(a - y) < Math.abs(b - y) ? a : b);
    const origin = nearest(start);
    const index = stops.indexOf(origin) + Math.sign(dy);
    const next = stops[index];
    const passedNext = next !== undefined && (scrollY - next) * Math.sign(dy) > 0;
    const target = next !== undefined && !passedNext && Math.abs(dy) > 60
      && (scrollY - origin) * Math.sign(dy) > 60 ? next : nearest(scrollY);
    settle(target);
  }, { passive: true });
  document.addEventListener('touchcancel', stop);
  window.addEventListener('wheel', release, { passive: true });
  window.addEventListener('keydown', event => {
    if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) release();
  });
  enabled.addEventListener('change', release);
}
