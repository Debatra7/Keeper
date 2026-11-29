// Global "sign in required" prompt. Deep components (panels, toasts, quota
// gates) can't reach App's auth modal state, so they dispatch this event and
// App opens the AuthScreen dialog. Keeps auth UI in one place.

export const SIGN_IN_REQUEST_EVENT = 'keeper:request-signin';

export function requestSignIn() {
  window.dispatchEvent(new Event(SIGN_IN_REQUEST_EVENT));
}
