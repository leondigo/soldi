// Swipe a row to the right to fire `onSwipe` (phone selection on Transactions).
//
// Touch only, and only while `enabled` — a mouse drag on the desktop table must
// stay a text selection. The row carries `touch-action: pan-y` (set in CSS), so
// the browser keeps vertical scrolling and hands us the horizontal moves.
// A gesture is decided after a few pixels: mostly sideways and rightwards is a
// swipe, anything else is left to the browser and we stop listening.

const DECIDE = 10; // px before we decide swipe vs scroll
const TRIGGER = 64; // px of pull that fires the swipe
const MAX_PULL = 96; // the row stops following the finger past this

export function swipeRight(node: HTMLElement, opts: { enabled: boolean; onSwipe: () => void }) {
  let o = opts;
  let start: { x: number; y: number; id: number } | null = null;
  let swiping = false;
  let suppressClick = false;

  function reset() {
    start = null;
    swiping = false;
    node.style.transition = 'transform 160ms ease-out';
    node.style.transform = '';
  }

  function down(e: PointerEvent) {
    if (!o.enabled || e.pointerType !== 'touch') return;
    if ((e.target as HTMLElement).closest('input:focus, textarea, select')) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    swiping = false;
  }

  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!swiping) {
      if (Math.hypot(dx, dy) < DECIDE) return;
      if (dx <= 0 || Math.abs(dy) > dx) { start = null; return; }
      swiping = true;
      node.style.transition = 'none';
    }
    node.style.transform = `translateX(${Math.max(0, Math.min(dx, MAX_PULL))}px)`;
  }

  function up(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    const fired = swiping && e.clientX - start.x >= TRIGGER;
    if (swiping) {
      // A drag is not a tap on the row. Browsers differ on whether a click follows
      // at all, so the guard expires instead of eating the next real tap.
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 400);
    }
    reset();
    if (fired) o.onSwipe();
  }

  function click(e: MouseEvent) {
    if (!suppressClick) return;
    suppressClick = false;
    e.stopPropagation();
    e.preventDefault();
  }

  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', reset);
  node.addEventListener('click', click, true);

  return {
    update(next: typeof opts) { o = next; },
    destroy() {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', reset);
      node.removeEventListener('click', click, true);
    },
  };
}
