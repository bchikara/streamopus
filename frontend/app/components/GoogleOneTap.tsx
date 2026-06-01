'use client';

import { useEffect } from 'react';

interface GoogleSignInResult {
  email: string;
  name: string;
  picture: string;
  sub: string;
  credential: string;
}

interface GoogleCredentialResponse {
  credential: string;
}

interface GooglePromptNotification {
  isNotDisplayed: () => boolean;
  isSkippedMoment: () => boolean;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }) => void;
  prompt: (callback: (notification: GooglePromptNotification) => void) => void;
}

interface GoogleIdentityServices {
  accounts: {
    id: GoogleAccountsId;
  };
}

interface GoogleOneTapProps {
  onSuccess?: (response: GoogleSignInResult) => void;
}

export default function GoogleOneTap({ onSuccess }: GoogleOneTapProps) {
  useEffect(() => {
    // Load Google One Tap script
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    document.body.appendChild(script);

    script.onload = () => {
      const google =
        typeof window !== 'undefined'
          ? (window as unknown as { google?: GoogleIdentityServices }).google
          : undefined;
      if (google) {
        // Get Google Client ID from environment variable
        const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

        if (!clientId || clientId === 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com') {
          return;
        }

        // Initialize Google One Tap
        google.accounts.id.initialize({
          client_id: clientId,
          callback: handleCredentialResponse,
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        // Display the One Tap prompt
        google.accounts.id.prompt((notification: GooglePromptNotification) => {
          if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
            // Handle cases where One Tap is not displayed
          }
        });
      }
    };

    function handleCredentialResponse(response: GoogleCredentialResponse) {
      // Decode JWT token to get user info
      const credential = response.credential;
      const payload = JSON.parse(atob(credential.split('.')[1])) as {
        email: string;
        name: string;
        picture: string;
        sub: string;
      };


      // Call the onSuccess callback if provided
      if (onSuccess) {
        onSuccess({
          email: payload.email,
          name: payload.name,
          picture: payload.picture,
          sub: payload.sub,
          credential: credential,
        });
      } else {
        // Default behavior: redirect to dashboard
        
        alert(`Welcome, ${payload.name}! Email: ${payload.email}`);
        // You would typically send this to your backend here
        // Example: await fetch('/api/auth/google', { method: 'POST', body: JSON.stringify({ credential }) })
        // Then redirect to dashboard
        // window.location.href = '/dashboard';
      }
    }

    return () => {
      // Cleanup
      if (document.body.contains(script)) {
        document.body.removeChild(script);
      }
    };
  }, [onSuccess]);

  return (
    <>
      {/* Google One Tap renders automatically, no visible component needed */}
      {/* You can add a div with id="g_id_onload" for more control if needed */}
    </>
  );
}
