<script lang="ts">
  // Settings → This device: the time zone the app's calendar follows, and
  // sign-out (which one depends on the install's AUTH_MODE).
  import { api } from '../lib/api';
  import { session } from '../lib/session.svelte';
  import { deviceTimeZone } from '../lib/timezone';
  import { getTimeZone, setTimeZone } from '../../../src/lib/dates';

  let zone = $state(getTimeZone());
  const here = deviceTimeZone();
  let tzBusy = $state(false);

  async function useDeviceZone() {
    tzBusy = true;
    error = '';
    try {
      const r = await api.settings.setTimeZone(here);
      setTimeZone(r.time_zone);
      zone = r.time_zone;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      tzBusy = false;
    }
  }

  let mode = $state<'code' | 'access' | null>(null);
  let error = $state('');
  let busy = $state(false);

  api.session
    .info()
    .then((r) => (mode = r.mode))
    .catch((err) => (error = err instanceof Error ? err.message : String(err)));

  async function signOut() {
    busy = true;
    error = '';
    try {
      await api.session.logout();
      session.signInNeeded = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      busy = false;
    }
  }
</script>

<div class="page-head"><h1>This device</h1></div>

<h2>Time zone</h2>
<p class="muted note">
  Decides which day "today" is: a coffee at 00:30 belongs to the new day. Soldi took it from the first device that
  opened it.
</p>
<p><strong>{zone.replace(/_/g, ' ')}</strong></p>
{#if here !== zone}
  <button onclick={useDeviceZone} disabled={tzBusy}>Use this device's: {here.replace(/_/g, ' ')}</button>
{/if}

<h2>Sign out</h2>

{#if mode === 'code'}
  <p class="muted note">
    Signing out only affects this device. To sign out everywhere (a lost phone), change the setup code: every
    device has to type the new one.
  </p>
  <button class="primary" onclick={signOut} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button>
{:else if mode === 'access'}
  <p class="muted note">You sign in through Cloudflare Access. Signing out ends that session on this browser.</p>
  <!-- Cloudflare Access's own sign-out address; it clears the Access cookie. -->
  <a class="button-link" href="/cdn-cgi/access/logout">Sign out</a>
{/if}
{#if error}<p class="error">{error}</p>{/if}

<style>
  .note {
    max-width: 60ch;
  }
  .button-link {
    display: inline-block;
    padding: 0.5rem 0.85rem;
    border-radius: var(--radius-sm);
    background: var(--ink);
    color: var(--white);
    font-weight: var(--weight-bold);
  }
  .button-link:hover {
    text-decoration: none;
    opacity: 0.85;
  }
</style>
