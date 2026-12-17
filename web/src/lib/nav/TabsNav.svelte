<script lang="ts">
  // Variant A — the shipped design: two full-bleed folder-tab rows at the top,
  // scrolling sideways on a phone. Always used on desktop.
  import { sections, notch, subTabsFor, type Section } from '../navmodel';

  let {
    path,
    section,
    inboxCount,
  }: { path: string; section: Section; inboxCount: number } = $props();

  const subTabs = $derived(subTabsFor(section));
  const sectionIndex = $derived(sections.indexOf(section));
  const subIndex = $derived(subTabs.findIndex((t) => t.path === path));

  // On a phone the tab rows scroll sideways; bring the open tab into view so
  // the notch is never off-screen after a deep link.
  $effect(() => {
    void path;
    for (const a of document.querySelectorAll<HTMLElement>('nav.tabs a.active')) {
      a.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  });
</script>

<!-- Folder tabs are the header: no brand or title above them. The open section's
     screens fold out as a second row beneath it. -->
<nav class="tabs main" data-nav>
  {#each sections as s, i}
    <a
      href={`#/${s.children[0]}`}
      class={notch(i, sectionIndex, sections.length)}
      class:gear={s.gear}
      class:plus={s.plus}
      title={s.title ?? s.label}
    >
      {s.label}
      {#if s.badge && inboxCount > 0}<span class="badge">{inboxCount}</span>{/if}
    </a>
  {/each}
</nav>

{#if subTabs.length}
  <nav class="tabs sub" data-nav>
    {#each subTabs as t, i}
      <a href={`#/${t.path}`} class={notch(i, subIndex, subTabs.length)}>
        {t.label}
        {#if t.path === 'inbox' && inboxCount > 0}<span class="badge">{inboxCount}</span>{/if}
      </a>
    {/each}
  </nav>
{/if}
