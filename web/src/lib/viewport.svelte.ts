// One reactive answer to "is this a phone?", shared by every page. The CSS
// breakpoint (640px, in app.css) and this one must stay in step: CSS decides
// how things look, this decides what is rendered (collapsed forms, chart
// geometry sized for the narrow viewBox).
const query = window.matchMedia('(max-width: 640px)');

export const viewport = $state({ narrow: query.matches, compact: false });

query.addEventListener('change', (e) => {
  viewport.narrow = e.matches;
});

// A second, wider tier used ONLY by the Transactions rows: an upright tablet
// (~830px) gets the phone's stacked rows, while the rest of that page and every
// other page keep the desktop layout. Matched by the 900px queries in
// pages/Transactions.svelte.
const compactQuery = window.matchMedia('(max-width: 900px)');
viewport.compact = compactQuery.matches;
compactQuery.addEventListener('change', (e) => {
  viewport.compact = e.matches;
});
