// "Get out of the way while I'm reading." Drives the side-tab variants: the tabs
// are out the moment you touch the page, and come back when you ask for them —
// a 2s long-press anywhere, or the handle on the spine.
//
// There is deliberately no idle timer. Tabs that slide back out on their own
// five seconds after you dismissed them are tabs you have to dismiss twice.
//
// Events inside [data-nav] don't count as activity: tapping a tab must not make
// the tab strip vanish under your thumb.

export function createReveal(opts: { holdMs?: number } = {}) {
  const holdMs = opts.holdMs ?? 2000;
  const MOVE_SLOP = 10; // px a long-press may drift before it's a drag, not a hold

  const state = $state({ visible: true });

  let ignoreUntil = 0;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let holdFrom: { x: number; y: number } | null = null;

  function inNav(e: Event) {
    return e.target instanceof Element && !!e.target.closest('[data-nav]');
  }

  // Touching the page dismisses the tabs. Touching the nav LEAVES THE STATE
  // ALONE — it must not force `visible = true`, or the handle's own pointerdown
  // opens the strip a beat before its click closes it again, and the first tap
  // on it does nothing at all.
  function activity(e: Event) {
    if (Date.now() < ignoreUntil) return;
    if (!inNav(e)) state.visible = false;
  }

  // Changing screens resets the scroll position, and that scroll event is not
  // the user reaching for the page — without this, picking a section closes the
  // strip before you can pick one of its screens.
  function keepFor(ms = 400) {
    ignoreUntil = Date.now() + ms;
  }

  function endHold() {
    holdFrom = null;
    clearTimeout(holdTimer);
  }

  function onPointerDown(e: PointerEvent) {
    activity(e);
    endHold();
    holdFrom = { x: e.clientX, y: e.clientY };
    holdTimer = setTimeout(() => {
      state.visible = true;
    }, holdMs);
  }

  function onPointerMove(e: PointerEvent) {
    if (!holdFrom) return;
    if (Math.hypot(e.clientX - holdFrom.x, e.clientY - holdFrom.y) > MOVE_SLOP) endHold();
  }

  // Returned straight to an $effect, which runs the teardown on unmount.
  function start() {
    // Capture, so a scrolling pane inside the page counts too (scroll doesn't bubble).
    addEventListener('scroll', activity, { capture: true, passive: true });
    addEventListener('wheel', activity, { passive: true });
    addEventListener('keydown', activity);
    addEventListener('pointerdown', onPointerDown);
    addEventListener('pointermove', onPointerMove, { passive: true });
    addEventListener('pointerup', endHold);
    addEventListener('pointercancel', endHold);
    return () => {
      removeEventListener('scroll', activity, { capture: true });
      removeEventListener('wheel', activity);
      removeEventListener('keydown', activity);
      removeEventListener('pointerdown', onPointerDown);
      removeEventListener('pointermove', onPointerMove);
      removeEventListener('pointerup', endHold);
      removeEventListener('pointercancel', endHold);
      clearTimeout(holdTimer);
    };
  }

  return { state, start, keepFor };
}
