<script lang="ts">
  // Plays the tour in lib/tour.svelte.ts: goes to the step's page, finds the
  // first of its `data-tour` targets that is on screen, rings it, and puts a
  // bubble next to it. It only points: the page underneath stays fully usable
  // (nothing here takes clicks except the bubble). No target → centred bubble.
  import { tour, nextStep, prevStep, endTour } from './tour.svelte';
  import { currentPath } from './navmodel';
  import type { Step } from './tours';

  const PAD = 6; // ring clearance around the target
  const GAP = 12; // between ring and bubble
  const EDGE = 12; // keep the bubble this far from the screen edge
  const FIRST_CHOICE_WAIT = 700; // ms the preferred target gets before a fallback may win
  const GIVE_UP = 1500; // ms before falling back to a centred bubble

  const step = $derived<Step | null>(tour.current ? tour.current.steps[tour.step] : null);

  let el = $state<HTMLElement | null>(null); // the ringed element
  let text = $state(''); // the step text, or the chosen target's own wording
  let searching = $state(false);
  let rect = $state<DOMRect | null>(null);
  let bubbleH = $state(0);
  let vw = $state(innerWidth);
  let vh = $state(innerHeight);

  function visible(e: Element | null): e is HTMLElement {
    if (!(e instanceof HTMLElement)) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // A new step: go to its page, then look for its target. Pages load their data
  // after they appear, so the search keeps trying for a moment; the first-listed
  // target gets a head start, so a fallback that renders before the data (an
  // empty state) doesn't win by being early.
  $effect(() => {
    const s = step;
    el = null;
    rect = null;
    if (!s) return;
    text = s.text;
    if (currentPath() !== s.page) location.hash = `#/${s.page}`;
    const targets = s.targets ?? [];
    if (targets.length === 0) return;
    searching = true;
    const started = performance.now();
    const timer = setInterval(() => {
      const waited = performance.now() - started;
      for (const [i, t] of targets.entries()) {
        if (i > 0 && waited < FIRST_CHOICE_WAIT) break;
        const found = document.querySelector(`[data-tour="${t.id}"]`);
        if (visible(found)) {
          el = found;
          text = t.text ?? s.text;
          found.scrollIntoView({ block: 'center', behavior: 'smooth' });
          stop();
          return;
        }
      }
      if (waited > GIVE_UP) stop();
    }, 100);
    function stop() {
      clearInterval(timer);
      searching = false;
    }
    return stop;
  });

  // Follow the target while the page scrolls, reflows or the nav slides: one
  // measurement per frame, only while a tour is open.
  $effect(() => {
    if (!tour.current) return;
    let frame = requestAnimationFrame(function track() {
      vw = innerWidth;
      vh = innerHeight;
      rect = el && el.isConnected && visible(el) ? el.getBoundingClientRect() : null;
      frame = requestAnimationFrame(track);
    });
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    if (!tour.current) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') return endTour();
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]');
      if (typing) return;
      if (e.key === 'ArrowRight') nextStep();
      else if (e.key === 'ArrowLeft') prevStep();
    }
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const bubbleW = $derived(Math.min(340, vw - 2 * EDGE));

  // Below the ring if it fits, else above, else (a target taller than the
  // screen) pinned to the bottom edge. Without a target: the middle.
  const bubblePos = $derived.by(() => {
    if (!rect) return { left: (vw - bubbleW) / 2, top: Math.max(EDGE, (vh - bubbleH) / 2) };
    const left = Math.min(Math.max(rect.left - PAD, EDGE), vw - bubbleW - EDGE);
    const below = rect.bottom + PAD + GAP;
    const above = rect.top - PAD - GAP - bubbleH;
    if (below + bubbleH <= vh - EDGE) return { left, top: below };
    if (above >= EDGE) return { left, top: above };
    return { left, top: vh - bubbleH - EDGE };
  });

  const last = $derived(tour.current ? tour.step === tour.current.steps.length - 1 : false);
</script>

{#if tour.current && step}
  {#if rect}
    <div
      class="tour-ring"
      style="left: {rect.left - PAD}px; top: {rect.top - PAD}px; width: {rect.width + 2 * PAD}px; height: {rect.height + 2 * PAD}px"
    ></div>
  {:else if !searching}
    <div class="tour-dim"></div>
  {/if}

  {#if !searching || rect}
    <div
      class="tour-bubble"
      role="dialog"
      aria-label={tour.current.title}
      bind:offsetHeight={bubbleH}
      style="left: {bubblePos.left}px; top: {bubblePos.top}px; width: {bubbleW}px"
    >
      <div class="tour-meta">
        <span>{tour.current.title} · {tour.step + 1}/{tour.current.steps.length}</span>
        <button class="ghost" onclick={endTour} aria-label="Close the tour" title="Close (Esc)">✕</button>
      </div>
      <h2>{step.title}</h2>
      <p>{text}</p>
      <div class="tour-actions">
        {#if tour.step > 0}<button class="ghost" onclick={prevStep}>Back</button>{/if}
        <span class="spacer"></span>
        <button class="primary" onclick={nextStep}>{last ? 'Done' : 'Next'}</button>
      </div>
    </div>
  {/if}
{/if}

<style>
  /* Above both navs (z-index 50/51 in app.css). Ring and dim never take clicks:
     the tour points, the person still does the pressing. */
  .tour-ring,
  .tour-dim,
  .tour-bubble {
    position: fixed;
    z-index: 1000;
  }
  .tour-ring {
    pointer-events: none;
    border: 3px solid var(--ink);
    border-radius: var(--radius-sm);
    box-shadow: 0 0 0 100vmax rgb(10 10 10 / 0.28);
  }
  .tour-dim {
    pointer-events: none;
    inset: 0;
    background: rgb(10 10 10 / 0.28);
  }
  .tour-bubble {
    background: var(--surface);
    border: 3px solid var(--ink);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 0.7rem 0.9rem 0.8rem;
  }
  .tour-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--muted);
    font-size: var(--text-caption);
  }
  .tour-meta button {
    padding: 0.2rem 0.45rem;
  }
  h2 {
    margin: 0.2rem 0 0.35rem;
    font-size: var(--text-md);
  }
  p {
    margin: 0;
    line-height: 1.4;
  }
  .tour-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }
  .spacer {
    flex: 1;
  }
</style>
