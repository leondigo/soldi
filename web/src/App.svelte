<script lang="ts">
  import { api } from './lib/api';
  import { viewport } from './lib/viewport.svelte';
  import { currentPath, routeFor, sectionFor } from './lib/navmodel';
  import TabsNav from './lib/nav/TabsNav.svelte';
  import SideNav from './lib/nav/SideNav.svelte';
  import Dashboard from './pages/Dashboard.svelte';
  import Transactions from './pages/Transactions.svelte';
  import Inbox from './pages/Inbox.svelte';
  import Budgets from './pages/Budgets.svelte';
  import Analysis from './pages/Analysis.svelte';
  import Import from './pages/Import.svelte';
  import Recurring from './pages/Recurring.svelte';
  import NetWorth from './pages/NetWorth.svelte';
  import Accounts from './pages/Accounts.svelte';
  import Advances from './pages/Advances.svelte';
  import Categories from './pages/Categories.svelte';
  import Rules from './pages/Rules.svelte';
  import SignIn from './pages/SignIn.svelte';
  import Device from './pages/Device.svelte';
  import Help from './pages/Help.svelte';
  import TourOverlay from './lib/TourOverlay.svelte';
  import { session } from './lib/session.svelte';
  import { initTimeZone } from './lib/timezone';

  // Pages read "today" while they set up, so they wait for the saved time zone.
  // Signing in reloads the page (SignIn.svelte), which runs this again.
  let tzReady = $state(false);
  initTimeZone().then(() => (tzReady = true));

  // Paths and grouping live in lib/navmodel.ts, shared by both navs; only the
  // path→component wiring stays here.
  const components: Record<string, any> = {
    '': Dashboard,
    transactions: Transactions,
    inbox: Inbox,
    budgets: Budgets,
    recurring: Recurring,
    networth: NetWorth,
    accounts: Accounts,
    advances: Advances,
    analysis: Analysis,
    categories: Categories,
    rules: Rules,
    import: Import,
    device: Device,
    help: Help,
  };

  // `?` opens the guide (Help) from anywhere, the usual help key (Gmail, GitHub).
  // Not while typing: a `?` in a payee or a note stays a `?`.
  addEventListener('keydown', (e) => {
    if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return;
    location.hash = '#/help';
  });

  let path = $state(currentPath());
  window.addEventListener('hashchange', () => {
    path = currentPath();
  });

  const route = $derived(routeFor(path));
  const Page = $derived(components[route.path]);
  const section = $derived(sectionFor(route.path));

  // Inbox size drives the badge; it is the only number in the nav, so it only
  // renders when there is actually something to triage.
  let inboxCount = $state(0);
  $effect(() => {
    void path; // refresh after categorizing, without a manual reload
    api.reports
      .summary()
      .then((s) => {
        inboxCount = s.uncategorized_count;
      })
      .catch(() => {
        inboxCount = 0;
      });
  });
</script>

<!-- Two navs, one per shape of screen: the folder rows need width the phone
     does not have, and the side strip needs an edge the desktop does not want
     to give up. They share lib/navmodel.ts, so the sections cannot drift. -->
{#if session.signInNeeded || session.setupProblem}
  <SignIn />
{:else}
  {#if viewport.narrow}
    <SideNav {path} {section} {inboxCount} />
  {:else}
    <TabsNav {path} {section} {inboxCount} />
  {/if}

  <div class="layout" class:nav-side={viewport.narrow}>
    {#if tzReady}<Page />{/if}
  </div>
  <TourOverlay />
{/if}
