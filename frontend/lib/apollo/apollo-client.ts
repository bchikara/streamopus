'use client';

import { ApolloClient, InMemoryCache, from } from '@apollo/client';
import { onError } from '@apollo/client/link/error';
import { setContext } from '@apollo/client/link/context';
import UploadHttpLink from 'apollo-upload-client/UploadHttpLink.mjs';

const uploadLink = new UploadHttpLink({
  uri: process.env.NEXT_PUBLIC_GRAPHQL_URL || 'http://localhost:8000/graphql',
  credentials: 'include', // Send cookies with requests
});

// Track if we've already handled logout to prevent multiple redirects
let isHandlingLogout = false;

// Error handling link
const errorLink = onError(({ graphQLErrors, networkError, operation }) => {
  if (graphQLErrors) {
    graphQLErrors.forEach(({ message, locations, path, extensions }) => {
      console.error(
        `[GraphQL error]: Message: ${message}, Location: ${locations}, Path: ${path}`,
        extensions
      );

      // Handle ANY UNAUTHENTICATED error - immediately clear and redirect
      if (extensions?.code === 'UNAUTHENTICATED' && !isHandlingLogout) {
        isHandlingLogout = true;

        if (typeof window !== 'undefined') {
          console.log('🚨 UNAUTHENTICATED error - forcing logout NOW');

          // DIRECTLY DELETE COOKIES
          document.cookie = 'accessToken=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
          document.cookie = 'accessToken=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=localhost;';
          document.cookie = 'refreshToken=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
          document.cookie = 'refreshToken=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=localhost;';
          document.cookie = 'token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
          document.cookie = 'token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=localhost;';

          // Clear localStorage
          localStorage.removeItem('token');
          localStorage.clear();

          console.log('🍪 Cookies & localStorage cleared');

          // Clear Apollo cache and redirect immediately
          client.clearStore().catch(err => {
            console.error('Error clearing cache:', err);
          });

          // Check if we're on a protected page
          const protectedRoutes = ['/dashboard', '/studio', '/editor', '/settings', '/profile'];
          const currentPath = window.location.pathname;
          const isProtectedRoute = protectedRoutes.some(route => currentPath.startsWith(route));

          console.log('🚪 Protected route:', isProtectedRoute, '- Redirecting to login');

          // Always redirect on protected routes, immediately
          if (isProtectedRoute) {
            window.location.replace('/signin?expired=true');
          } else {
            // On public pages, just reset the flag
            isHandlingLogout = false;
          }
        }
      }
    });
  }

  if (networkError) {
    console.error(`[Network error]: ${networkError}`);
  }
});

// Auth link to add token to headers
const authLink = setContext((_, { headers }) => {
  let token: string | null = null;
  let tokenSource = 'none';

  if (typeof window !== 'undefined') {
    // Try to get token from localStorage first
    const localToken = localStorage.getItem('token');
    if (localToken) {
      token = localToken;
      tokenSource = 'localStorage';
    } else {
      // If not in localStorage, try to get from cookies
      const cookies = document.cookie.split(';');
      const accessTokenCookie = cookies.find(c => c.trim().startsWith('accessToken='));
      if (accessTokenCookie) {
        token = accessTokenCookie.split('=')[1];
        tokenSource = 'cookie';
      }
    }
  }

  return {
    headers: {
      ...headers,
      authorization: token ? `Bearer ${token}` : '',
    },
  };
});

// Create Apollo Client
export const client = new ApolloClient({
  link: from([errorLink, authLink, uploadLink]),
  cache: new InMemoryCache({
    typePolicies: {
      Query: {
        fields: {
          sessions: {
            merge(existing, incoming) {
              return incoming;
            },
          },
        },
      },
    },
  }),
  defaultOptions: {
    watchQuery: {
      fetchPolicy: 'cache-and-network',
      errorPolicy: 'none', // Let errors flow to errorLink
    },
    query: {
      fetchPolicy: 'network-only',
      errorPolicy: 'none', // Let errors flow to errorLink
    },
    mutate: {
      errorPolicy: 'none', // Let errors flow to errorLink
    },
  },
  connectToDevTools: process.env.NODE_ENV === 'development',
});
