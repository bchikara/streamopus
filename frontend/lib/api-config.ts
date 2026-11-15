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

export const API_BASE_URL = CONFIGURED || 'http://localhost:8000';

export const getApiUrl = apiOrigin;

export function getGraphQLUrl(): string {
  return `${apiOrigin()}/graphql`;
}

export const apiConfig = {
  getApiUrl,
  getGraphQLUrl,
};
