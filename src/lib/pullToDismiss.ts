// Take over only a downward gesture that starts at the top of the sheet.
// Leave upward scrolling, horizontal vocabulary swipes and zoom to the browser.
export function pullToDismiss(sheet: HTMLElement, close: () => void) {
  const mobile = matchMedia('(max-width: 900px)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let backdrop: HTMLElement | null = null;
  let origin: { x: number; y: number; time: number; height: number } | null = null;
  let distance = 0;
  let returning: Animation[] = [];

  function reset() {
    origin = null;
    distance = 0;
    sheet.style.removeProperty('transform');
    if (backdrop) backdrop.style.removeProperty('opacity');
  }

  function cancel() {
    if (distance && !reduce.matches) {
      const options = { duration: 190, easing: 'cubic-bezier(.2,.8,.3,1)' };
      returning = [sheet.animate([{ transform: sheet.style.transform }, { transform: 'none' }], options)];
      if (backdrop) returning.push(backdrop.animate([{ opacity: backdrop.style.opacity }, { opacity: 1 }], options));
    }
    reset();
  }

  function begin(e: TouchEvent) {
    if (e.touches.length !== 1) return cancel();
    if (e.target instanceof Element && e.target.closest('[data-no-pull]')) return;
    if (!mobile.matches || sheet.scrollTop > 0 || sheet.matches('.opening,.closing')) return;
    for (const animation of returning) animation.cancel();
    backdrop = sheet.parentElement?.querySelector<HTMLElement>('.sheet-backdrop') ?? null;
    const touch = e.touches[0];
    origin = { x: touch.clientX, y: touch.clientY, time: e.timeStamp, height: sheet.clientHeight };
  }

  function move(e: TouchEvent) {
    if (!origin) return;
    if (!e.cancelable || e.touches.length !== 1 || !mobile.matches) return cancel();
    const touch = e.touches[0];
    const dy = touch.clientY - origin.y;
    if (!distance && (dy <= Math.abs(touch.clientX - origin.x) || sheet.scrollTop > 0)) {
      origin = null;
      return;
    }
    e.preventDefault();
    distance = Math.max(0, Math.min(dy, origin.height));
    sheet.style.transform = 'translate3d(0,' + distance + 'px,0)';
    if (backdrop) backdrop.style.opacity = String(1 - distance / origin.height);
  }

  function end(e: TouchEvent) {
    if (!origin) return;
    const velocity = distance / Math.max(1, e.timeStamp - origin.time);
    if (distance >= Math.min(120, origin.height * 0.2) || (distance >= 40 && velocity > 0.55)) {
      close();
      reset();
    } else {
      cancel();
    }
  }

  sheet.addEventListener('touchstart', begin, { passive: true });
  sheet.addEventListener('touchmove', move, { passive: false });
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', cancel);
  return { destroy() {
    for (const animation of returning) animation.cancel();
    sheet.removeEventListener('touchstart', begin);
    sheet.removeEventListener('touchmove', move);
    sheet.removeEventListener('touchend', end);
    sheet.removeEventListener('touchcancel', cancel);
  }};
}
