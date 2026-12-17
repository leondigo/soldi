<script lang="ts">
  // The phone nav: folder tabs stood on end against the screen edge, text
  // reading bottom-to-top. Sections run the full height of the left edge; the
  // open section's screens stand on the right. Both are walls: open, they squeeze
  // the sheet narrower (see --wall-l/--wall-r below). They are gone the moment
  // you touch the page, and come back on a 2s press or the handle.
  //
  // Main run and sub run are separate strips, never nested: it is the main run
  // alone that leaves a spine behind, and the spine is the tabs' own 8px, not a
  // border — so the open section reads as a white gap in the black line.
  //
  // The label sits in its own span: the rotation that stands the text up would
  // also rotate the tab's corner radii, and the folder notch has to stay square
  // to the screen.
  import { sections, notch, subTabsFor, type Section } from '../navmodel';
  import { createReveal } from '../reveal.svelte';

  let {
    path,
    section,
    inboxCount,
  }: {
    path: string;
    section: Section;
    inboxCount: number;
  } = $props();

  const active = $derived(sections.indexOf(section));
  const subTabs = $derived(subTabsFor(section));
  const subIndex = $derived(subTabs.findIndex((t) => t.path === path));

  const reveal = createReveal();
  $effect(reveal.start);
  $effect(() => {
    void path; // a screen change is not the user reaching for the page
    reveal.keepFor();
  });

  // How far the handle sits from the edge, measured rather than guessed: the
  // strip's width depends on the longest label's rendered height.
  let mainWidth = $state(44);

  // Vertical centre of the selected tab, measured: tabs share the height by
  // flex-grow, so their sizes depend on the labels. The strip only slides
  // sideways, so the rect's y is the same open or closed.
  let mainCol: HTMLElement | undefined = $state();
  let dotY = $state(22);
  function measure() {
    const a = mainCol?.querySelector('a.active');
    if (!a) return;
    const r = a.getBoundingClientRect();
    dotY = r.top + r.height / 2;
  }
  $effect(() => {
    void active;
    void mainWidth;
    measure();
    addEventListener('resize', measure);
    mainCol?.addEventListener('scroll', measure, { passive: true });
    const col = mainCol;
    return () => {
      removeEventListener('resize', measure);
      col?.removeEventListener('scroll', measure);
    };
  });

  // Which way the chevron points: the way the strip will move — back when it's
  // open, out when it's closed. It is an SVG path, not a '‹': see the .chev
  // rules for why nothing with its own metrics would sit centred in the dot.
  const chev = $derived(reveal.state.visible ? 'left' : 'right');

  // The strips are walls and the page is squeezed between them: an open strip
  // takes its width out of the page's padding, so the text reflows narrower and
  // runs longer. Published as variables on <html> because .layout is a sibling,
  // not a child. The left wall's 8px spine is already clear of the page.
  const HANDLE_CLEAR = 28;
  let subWidth = $state(0);
  $effect(() => {
    const el = document.documentElement.style;
    const open = reveal.state.visible;
    // Open, the handle stands in the gap beside the strip (a 26px dot, 4px short
    // of the strip), so the wall reserves room for it too — otherwise the dot
    // sits on top of the first column of text.
    el.setProperty('--wall-l', open ? `${Math.max(mainWidth - 8, 0) + HANDLE_CLEAR}px` : '0px');
    el.setProperty('--wall-r', open && subTabs.length ? `${subWidth}px` : '0px');
  });
  $effect(() => {
    return () => {
      document.documentElement.style.removeProperty('--wall-l');
      document.documentElement.style.removeProperty('--wall-r');
    };
  });
  // The reflow can clamp the scroll position, and that scroll event is not the
  // user reaching for the page — same guard as a screen change.
  $effect(() => {
    void reveal.state.visible;
    reveal.keepFor(500);
  });
</script>

<div
  class="sidenav main-strip left"
  class:shown={reveal.state.visible}
  bind:clientWidth={mainWidth}
  data-nav
>
  <div class="col main" bind:this={mainCol}>
    {#each sections as s, i}
      <a
        href={`#/${s.children[0]}`}
        class={notch(i, active, sections.length)}
        class:glyph={s.gear || s.plus}
        title={s.title ?? s.label}
        tabindex={reveal.state.visible ? 0 : -1}
      >
        {#if s.gear || s.plus}<span class="flat">{s.label}</span>{:else}<span class="up"
            >{s.label}</span
          >{/if}
        {#if s.badge && inboxCount > 0}<span class="badge">{inboxCount}</span>{/if}
      </a>
    {/each}
  </div>
</div>

<!-- The open section's screens: the desktop's second row, rotated, on the far
     edge. It closes without a trace — only the main run leaves a spine. -->
{#if subTabs.length}
  <div
    class="sidenav sub-strip right"
    class:shown={reveal.state.visible}
    bind:clientWidth={subWidth}
    data-nav
  >
    <div class="col sub">
      {#each subTabs as t, i}
        <a
          href={`#/${t.path}`}
          class={notch(i, subIndex, subTabs.length)}
          tabindex={reveal.state.visible ? 0 : -1}
        >
          <span class="up">{t.label}</span>
          {#if t.path === 'inbox' && inboxCount > 0}<span class="badge">{inboxCount}</span>{/if}
        </a>
      {/each}
    </div>
  </div>
{/if}

<!-- Lives outside the strip so it stays put while the strip slides away: the
     handle you pull the tabs back out by. It never touches the strip — see the
     .sidetoggle rules for why a handle growing out of the line had to go. -->
<button
  class="sidetoggle left"
  class:shown={reveal.state.visible}
  style="--strip-w: {mainWidth}px; --dot-y: {dotY}px"
  data-nav
  onclick={() => (reveal.state.visible = !reveal.state.visible)}
  aria-label={reveal.state.visible ? 'Hide the tabs' : 'Show the tabs'}
>
  <svg class="chev {chev}" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M15 5 9 12 15 19" />
  </svg>
</button>
