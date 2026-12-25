// fetch for logged-in API calls. The browser sends the session cookie by itself;
// if the server says the session is over, the app is told so it can go back to the login page.
export async function apiFetch(url, options) {
  const r = await fetch(url, options);
  if (r.status === 401) window.dispatchEvent(new Event("session-expired"));
  return r;
}

export const SESSION_EXPIRED_MESSAGE = "Your session expired after 8 hours. Please log in again.";
