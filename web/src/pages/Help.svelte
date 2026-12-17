<script lang="ts">
  // The guide (⚙ → Help, or `?` anywhere): every topic from lib/guide.ts, with
  // a search, an index, a picture for the reader's layout, the way to the screen
  // in that layout's words, and two ways into the app: "Go there" opens the
  // screen, "Show me" plays its tour (lib/tours.ts) on the real screen.
  //
  // Links to a topic are plain hashes, #/help?t=<id>, so any screen (or a tour,
  // or the README) can point at one. The pictures come from scripts/guide-shots.ts.
  import { onMount } from 'svelte';
  import {
    guide,
    blocks,
    spans,
    searchText,
    shotUrl,
    SHOT_SIZE,
    whereIs,
    type Lang,
    type Layout,
    type Topic,
  } from '../lib/guide';
  import { startTour } from '../lib/tour.svelte';
  import { tourById } from '../lib/tours';
  import { viewport } from '../lib/viewport.svelte';

  const LANG_KEY = 'soldi.guide.lang';
  function firstLang(): Lang {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'it') return saved;
    return navigator.language.toLowerCase().startsWith('it') ? 'it' : 'en';
  }
  let lang = $state<Lang>(firstLang());
  $effect(() => localStorage.setItem(LANG_KEY, lang));

  // The pictures follow the screen you hold, unless you pick another layout
  // (to help someone on a phone while you sit at the computer).
  const ownLayout = $derived<Layout>(viewport.narrow ? 'phone' : viewport.compact ? 'tablet' : 'desktop');
  let pickedLayout = $state<Layout | null>(null);
  const layout = $derived(pickedLayout ?? ownLayout);

  const L = {
    en: {
      title: 'Guide',
      search: 'Search the guide: “refund”, “budget”, “cash”…',
      contents: 'Contents',
      pictures: 'Pictures for',
      none: 'Nothing in the guide matches that.',
      where: 'Where',
      go: 'Go there',
      show: 'Show me',
      showHint: 'A short tour on the real screen. It only points, it never changes anything.',
      top: 'Back to the top',
      enlarge: 'Open the picture full size',
      intro: 'Everything Soldi does, step by step. Pick a topic, or search. On a computer, press ? on any page to come back here.',
      layouts: { phone: 'Phone', tablet: 'iPad', desktop: 'Computer' },
      hidden: 'On a phone the tabs hide while you scroll: tap the arrow on the left edge to bring them back.',
    },
    it: {
      title: 'Guida',
      search: 'Cerca nella guida: “rimborso”, “budget”, “contanti”…',
      contents: 'Indice',
      pictures: 'Immagini per',
      none: 'Nessun argomento corrisponde.',
      where: 'Dove',
      go: 'Vai lì',
      show: 'Fammi vedere',
      showHint: 'Un breve tour sulla schermata vera. Indica soltanto, non cambia mai niente.',
      top: 'Torna su',
      enlarge: 'Apri l’immagine a grandezza piena',
      intro: 'Tutto quello che fa Soldi, passo per passo. Scegli un argomento o cerca. Sul computer premi ? in qualsiasi pagina per tornare qui.',
      layouts: { phone: 'Telefono', tablet: 'iPad', desktop: 'Computer' },
      hidden: 'Sul telefono le schede si nascondono mentre scorri: tocca la freccia sul bordo sinistro per farle tornare.',
    },
  } as const;
  const tx = $derived(L[lang]);

  let query = $state('');
  const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
  function shown(topic: Topic): boolean {
    if (!words.length) return true;
    // Search both languages: someone may type the English button name in Italian.
    const hay = `${searchText(topic, 'en')} ${searchText(topic, 'it')}`;
    return words.every((w) => hay.includes(w));
  }
  const sections = $derived(
    guide.map((s) => ({ ...s, topics: s.topics.filter(shown) })).filter((s) => s.topics.length > 0)
  );

  // A picture that isn't there yet (shots not taken, or a topic without one)
  // simply isn't shown.
  let missing = $state<Record<string, true>>({});

  // ── deep links: #/help?t=<id> ──────────────────────────────────────────────
  function topicFromHash(): string | null {
    const q = location.hash.split('?')[1] ?? '';
    return new URLSearchParams(q).get('t');
  }
  function scrollToTopic() {
    const id = topicFromHash();
    if (!id) return;
    query = '';
    // After the list re-renders without the filter.
    requestAnimationFrame(() => document.getElementById(`g-${id}`)?.scrollIntoView({ block: 'start' }));
  }
  onMount(() => {
    scrollToTopic();
    addEventListener('hashchange', scrollToTopic);
    return () => removeEventListener('hashchange', scrollToTopic);
  });

  let indexOpen = $state(false);
</script>

<div class="page-head" id="g-top">
  <h1>{tx.title}</h1>
  <div class="seg lang" role="group" aria-label="Language / Lingua">
    <button class:primary={lang === 'it'} aria-pressed={lang === 'it'} onclick={() => (lang = 'it')}>Italiano</button>
    <button class:primary={lang === 'en'} aria-pressed={lang === 'en'} onclick={() => (lang = 'en')}>English</button>
  </div>
</div>

<div class="guide">
  <aside class="index" aria-label={tx.contents}>
    <input type="search" bind:value={query} placeholder={tx.search} aria-label={tx.search} class="search" />

    <div class="layout-pick">
      <span class="t-label">{tx.pictures}</span>
      <div class="seg" role="group" aria-label={tx.pictures}>
        {#each ['phone', 'tablet', 'desktop'] as const as l}
          <button class:primary={layout === l} aria-pressed={layout === l} onclick={() => (pickedLayout = l === ownLayout ? null : l)}>
            {tx.layouts[l]}
          </button>
        {/each}
      </div>
    </div>

    <details class="toc" open={!viewport.narrow || indexOpen} ontoggle={(e) => (indexOpen = e.currentTarget.open)}>
      <summary>{tx.contents}</summary>
      {#each sections as s (s.id)}
        <p class="toc-sec">{s.title[lang]}</p>
        <ul>
          {#each s.topics as topic (topic.id)}
            <li><a href={`#/help?t=${topic.id}`} onclick={() => viewport.narrow && (indexOpen = false)}>{topic.title[lang]}</a></li>
          {/each}
        </ul>
      {/each}
    </details>
  </aside>

  <div class="content">
    {#if !query}<p class="muted intro">{tx.intro}</p>{/if}
    {#if sections.length === 0}<p class="muted">{tx.none}</p>{/if}

    {#each sections as s (s.id)}
      <section class="card">
        <div class="section-head"><h2>{s.title[lang]}</h2></div>

        {#each s.topics as topic (topic.id)}
          {@const tour = topic.tour ? tourById(topic.tour) : undefined}
          {@const src = shotUrl(topic.id, layout)}
          <article id={`g-${topic.id}`}>
            <h3>{topic.title[lang]}</h3>

            <p class="where">
              <span class="t-label">{tx.where}</span>
              {#each spans(whereIs(topic.page, layout, lang), lang) as sp}{#if sp.kind === 'bold'}<strong>{sp.text}</strong>{:else}{sp.text}{/if}{/each}
            </p>

            {#if topic.shot && !missing[src]}
              <figure class:phone={layout === 'phone'}>
                <a href={src} target="_blank" rel="noopener" title={tx.enlarge}>
                  <img
                    {src}
                    width={SHOT_SIZE[layout].width}
                    height={SHOT_SIZE[layout].height}
                    alt={`${topic.title[lang]} — ${tx.layouts[layout]}`}
                    loading="lazy"
                    onerror={() => (missing = { ...missing, [src]: true })}
                  />
                </a>
              </figure>
            {/if}

            {#each blocks(topic.body[lang]) as b}
              {#snippet line(text: string)}
                {#each spans(text, lang) as sp}{#if sp.kind === 'bold'}<strong>{sp.text}</strong>{:else if sp.kind === 'code'}<code>{sp.text}</code>{:else if sp.kind === 'link'}<a href={`#/help?t=${sp.id}`}>{sp.text}</a>{:else}{sp.text}{/if}{/each}
              {/snippet}
              {#if b.kind === 'p'}
                <p>{@render line(b.items[0]!)}</p>
              {:else if b.kind === 'ol'}
                <ol>{#each b.items as it}<li>{@render line(it)}</li>{/each}</ol>
              {:else}
                <ul>{#each b.items as it}<li>{@render line(it)}</li>{/each}</ul>
              {/if}
            {/each}

            <div class="actions">
              <button class="primary" onclick={() => (location.hash = `#/${topic.page}`)}>{tx.go} →</button>
              {#if tour}
                <button onclick={() => startTour(tour.id)} title={tx.showHint}>{tx.show}</button>
              {/if}
              {#if viewport.narrow}<a class="top" href="#/help?t=top" onclick={(e) => { e.preventDefault(); scrollTo({ top: 0 }); }}>{tx.top} ↑</a>{/if}
            </div>
          </article>
        {/each}
      </section>
    {/each}

    {#if layout === 'phone'}<p class="muted t-small">{tx.hidden}</p>{/if}
  </div>
</div>

<style>
  .lang { margin-left: auto; }
  .seg { display: inline-flex; flex-wrap: wrap; gap: 0.3rem; }

  .guide {
    display: grid;
    grid-template-columns: 15rem minmax(0, 1fr);
    gap: var(--space-14);
    align-items: start;
  }
  .index {
    position: sticky;
    top: var(--space-5);
    max-height: calc(100vh - 2 * var(--space-5));
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding-right: 0.3rem;
  }
  .search { width: 100%; }
  .layout-pick { display: flex; flex-direction: column; gap: 0.3rem; }

  .toc summary {
    font-weight: var(--weight-black);
    cursor: pointer;
    list-style: none;
  }
  .toc summary::-webkit-details-marker { display: none; }
  .toc-sec {
    margin: var(--space-5) 0 0.2rem;
    color: var(--muted);
    font-size: var(--text-small);
  }
  .toc ul { list-style: none; margin: 0; padding: 0; }
  .toc li { margin: 0.15rem 0; }
  .toc a { color: var(--ink); text-decoration: none; }
  .toc a:hover { text-decoration: underline; }

  .content { max-width: 46rem; }
  .intro { margin-top: 0; }

  article {
    scroll-margin-top: var(--space-5);
    padding-bottom: var(--space-9);
    margin-bottom: var(--space-9);
    border-bottom: 2px solid var(--grid);
  }
  article:last-child { border-bottom: 0; margin-bottom: 0; }
  article h3 { margin: 0 0 0.3rem; font-size: var(--text-lg); }
  article p, article li { line-height: 1.5; }
  article ol, article ul { padding-left: 1.3rem; }
  article li { margin: 0.25rem 0; }

  .where { margin: 0 0 var(--space-5); font-size: var(--text-small); }
  .where .t-label { margin-right: 0.4rem; }

  figure {
    margin: 0 0 var(--space-5);
    border: 3px solid var(--ink);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    overflow: hidden;
    background: var(--white);
  }
  figure.phone { max-width: 20rem; }
  figure img { display: block; width: 100%; height: auto; }

  code {
    font-size: 0.9em;
    background: var(--grid);
    padding: 0 0.3rem;
    border-radius: var(--radius-xs);
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: var(--space-5);
  }
  .top { margin-left: auto; font-size: var(--text-small); }

  /* Phone: one column; the index folds into a "Contents" line under the search. */
  @media (max-width: 640px) {
    .guide { grid-template-columns: minmax(0, 1fr); gap: var(--space-9); }
    .index { position: static; max-height: none; overflow: visible; padding: 0; }
    .toc summary::after { content: ' ▾'; }
    .toc[open] summary::after { content: ' ▴'; }
  }
</style>
