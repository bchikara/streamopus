const CONFIGURED = process.env.NEXT_PUBLIC_API_URL;

/**
 * Where the API lives. The configured address (NEXT_PUBLIC_API_URL) in every
 * real deployment. Only in development, when the page is opened on a network
 * address (a phone on the same Wi-Fi) and the configured API is localhost, the
 * API is this machine on port 8000. Several modules used to build
 * "<page host>:8000" themselves, which only ever worked on a developer machine.
 */
export function apiOrigin(): string {
  if (typeof window === 'undefined') return CONFIGURED || 'http://localhost:8000';
  const { hostname, protocol } = window.location;
  const configuredLocal = !CONFIGURED || /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(CONFIGURED);
  if (configuredLocal && hostname !== 'localhost' && hostname !== '127.0.0.1') return `${protocol}//${hostname}:8000`;
  return CONFIGURED || 'http://localhost:8000';
}

/**
 * The same address as a value, worked out once when the module loads in the browser,
 * so pages opened from a phone on the same Wi-Fi reach this machine instead of the
 * phone's own localhost. Unchanged on localhost and in every real deployment.
 */
export const API_BASE_URL = apiOrigin();

export const getApiUrl = apiOrigin;

export const apiConfig = {
  getApiUrl,
};
