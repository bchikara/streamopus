/**
 * Keep a fresh access token the way the app expects a signed-in visitor to
 * have one: in localStorage for bearer calls, in a readable cookie scoped to
 * the site (JS cannot set httpOnly; the JWT itself is the bearer), and an
 * event so the user profile and socket pick it up in this tab. Secure only
 * over HTTPS so plain `npm run dev` on http://localhost still works.
 */
export function rememberToken(token: string, maxAgeSeconds = 60 * 60 * 24 * 30): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem('token', token);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `accessToken=${token}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event('auth-token-changed'));
}
