// Set by lib/api.ts from the server's answers (AUTH_MODE=code). Either one makes
// App.svelte show the sign-in screen instead of the page.
export const session = $state({
  /** "Sign in to continue": no valid cookie on this device. */
  signInNeeded: false,
  /** The install has no usable SETUP_CODE yet; the server's reason. */
  setupProblem: '',
});
