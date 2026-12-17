<script lang="ts">
  // Shown instead of the app when the server asks for the setup code
  // (AUTH_MODE=code, DECISIONS § 26). Typed once per device; the device then
  // stays signed in for a year, renewed whenever it is used.
  import { api } from '../lib/api';
  import { session } from '../lib/session.svelte';

  let code = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!code.trim() || busy) return;
    busy = true;
    error = '';
    try {
      await api.session.login(code);
      // Every page loads its own data on mount: a reload is the simplest way to
      // fetch it all again now that the device is signed in.
      location.reload();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      busy = false;
    }
  }
</script>

<main class="signin">
  <h1>Soldi</h1>
  {#if session.setupProblem}
    <!-- The install has no usable SETUP_CODE: say exactly where to set it,
         instead of every screen showing a bare server error. -->
    <p><strong>Soldi isn't set up yet.</strong> {session.setupProblem}</p>
    <ol class="steps">
      <li>In the Cloudflare dashboard, open <strong>Workers &amp; Pages</strong> and click this app's Worker.</li>
      <li>Go to <strong>Settings → Variables and Secrets</strong> and click <strong>Add</strong>.</li>
      <li>Type: <strong>Secret</strong>. Name: <code>SETUP_CODE</code>. Value: a code of at least 20 characters
        that you use nowhere else. A short sentence works well.</li>
      <li>Save and deploy, then come back here.</li>
    </ol>
    <p class="muted">You type this code once on each device. Keep it in your password manager.</p>
    <button class="primary" onclick={() => location.reload()}>Check again</button>
  {:else}
  <p class="muted">Type your setup code. You only do this once on each device.</p>
  <form onsubmit={submit}>
    <!-- type=password + current-password so the phone's password manager can
         offer to save it and fill it on the next device. -->
    <input
      type="password"
      name="code"
      autocomplete="current-password"
      aria-label="Setup code"
      placeholder="Setup code"
      bind:value={code}
      required
    />
    <button class="primary" type="submit" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Sign in'}</button>
  </form>
  {#if error}<p class="error">{error}</p>{/if}
  <p class="muted small">Lost a phone? Change the setup code: every device is signed out.</p>
  {/if}
</main>

<style>
  .signin {
    max-width: 26rem;
    margin: 0 auto;
    padding: 18vh var(--gutter-page) 3rem;
  }
  form {
    display: flex;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  input {
    flex: 1;
    min-width: 0;
  }
  .steps {
    padding-left: 1.25rem;
    line-height: 1.5;
  }
  .steps li {
    margin-bottom: 0.4rem;
  }
  .small {
    margin-top: 2rem;
    font-size: 0.85rem;
  }
</style>
