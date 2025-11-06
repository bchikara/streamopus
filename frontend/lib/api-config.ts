/**
 * Dynamic API Configuration
 *
 * Automatically detects the current host and uses the appropriate backend URL.
 * Works both locally (localhost) and over network (192.168.x.x)
 */

export function getApiUrl(): string {
  // Server-side: use environment variable
  if (typeof window === 'undefined') {
    return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  }

  // Client-side: use current hostname
  const hostname = window.location.hostname;
  const protocol = window.location.protocol;

  // If accessing via localhost, use localhost for backend
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return 'http://localhost:8000';
  }

  // If accessing via network IP, use same IP for backend
  return `${protocol}//${hostname}:8000`;
}

export function getGraphQLUrl(): string {
  return `${getApiUrl()}/graphql`;
}

export function getMediaMTXUrl(): string {
  // Server-side: use environment variable
  if (typeof window === 'undefined') {
    return process.env.NEXT_PUBLIC_MEDIAMTX_URL || 'http://localhost:8889';
  }

  // Client-side: use current hostname
  const hostname = window.location.hostname;
  const protocol = window.location.protocol;

  // If accessing via localhost, use localhost for MediaMTX
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return 'http://localhost:8889';
  }

  // If accessing via network IP, use same IP for MediaMTX
  return `${protocol}//${hostname}:8889`;
}

export const apiConfig = {
  getApiUrl,
  getGraphQLUrl,
  getMediaMTXUrl,
};
