export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export function getApiUrl(): string {
  if (typeof window === 'undefined') {
    return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  }

  const hostname = window.location.hostname;
  const protocol = window.location.protocol;

  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return 'http://localhost:8000';
  }

  return `${protocol}//${hostname}:8000`;
}

export function getGraphQLUrl(): string {
  return `${getApiUrl()}/graphql`;
}

export const apiConfig = {
  getApiUrl,
  getGraphQLUrl,
};
