// The one description of the app's navigation, shared by every nav variant.
// Components live in App.svelte; this file is labels and grouping only, so a
// nav experiment can import it without dragging in twelve pages.

export type Route = { path: string; label: string };
export type Section = {
  label: string;
  title?: string;
  children: string[];
  badge?: boolean;
  gear?: boolean;
  plus?: boolean;
};

// Every screen keeps its own path, so existing deep links (#/transactions?category=…)
// still work. `label` is the sub-tab caption inside its section.
export const routes: Route[] = [
  { path: '', label: 'Dashboard' },
  { path: 'transactions', label: 'All' },
  { path: 'inbox', label: 'Inbox' },
  { path: 'budgets', label: 'This month' },
  { path: 'recurring', label: 'Recurring' },
  { path: 'networth', label: 'Overview' },
  { path: 'accounts', label: 'Accounts' },
  { path: 'advances', label: 'Owed to me' },
  { path: 'analysis', label: 'Analysis' },
  { path: 'categories', label: 'Categories' },
  { path: 'rules', label: 'Rules' },
  { path: 'import', label: 'Import' },
  { path: 'device', label: 'This device' },
  { path: 'help', label: 'Help' },
];

// Primary nav: five destinations, with import on the left and settings on the
// right. Configuration screens (categories, rules) sit behind the gear rather
// than competing with the daily screens.
// Import leads the row as a bare "+": it is the one screen you reach with a
// file in hand, and hunting for it behind the gear made every import a detour.
export const sections: Section[] = [
  { label: '+', title: 'Import a bank CSV', children: ['import'], plus: true },
  { label: 'Dashboard', children: [''] },
  { label: 'Transactions', children: ['transactions', 'inbox'], badge: true },
  { label: 'Budget', children: ['budgets', 'recurring'] },
  { label: 'Net worth', children: ['networth', 'accounts', 'advances'] },
  { label: 'Analysis', children: ['analysis'] },
  { label: '⚙', title: 'Settings', children: ['categories', 'rules', 'device', 'help'], gear: true },
];

export function currentPath(): string {
  return location.hash.replace(/^#\/?/, '').split('?')[0] ?? '';
}

export function routeFor(path: string): Route {
  return routes.find((r) => r.path === path) ?? routes[0];
}

export function sectionFor(path: string): Section {
  return (
    sections.find((s) => s.children.includes(path)) ??
    sections.find((s) => s.children.includes(''))!
  );
}

// A section with one screen has no sub row: the tab already is the screen.
export function subTabsFor(section: Section): Route[] {
  return section.children.length > 1 ? section.children.map(routeFor) : [];
}

// Folder-tab corners: the neighbours of the active tab round toward it, and the
// run's ends are marked so each variant's CSS can round its outer corners.
export function notch(i: number, active: number, n: number): string {
  const c = [i === 0 ? 'first' : '', i === n - 1 ? 'last' : ''];
  if (i === active) c.push('active');
  else if (i === active - 1) c.push('before-active');
  else if (i === active + 1) c.push('after-active');
  return c.filter(Boolean).join(' ');
}
