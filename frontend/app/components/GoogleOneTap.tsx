'use client';

import { useEffect } from 'react';

interface GoogleOneTapProps {
  onSuccess?: (response: any) => void;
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
      if (typeof window !== 'undefined' && (window as any).google) {
        // Get Google Client ID from environment variable
        const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

        if (!clientId || clientId === 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com') {
          console.warn('⚠️ Google Client ID not configured. Please add NEXT_PUBLIC_GOOGLE_CLIENT_ID to your .env.local file.');
          console.warn('📖 See GOOGLE_SETUP.md for instructions.');
          return;
        }

        // Initialize Google One Tap
        (window as any).google.accounts.id.initialize({
          client_id: clientId,
          callback: handleCredentialResponse,
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        // Display the One Tap prompt
        (window as any).google.accounts.id.prompt((notification: any) => {
          if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
            // Handle cases where One Tap is not displayed
            console.log('Google One Tap not displayed:', notification.getNotDisplayedReason());
          }
        });
      }
    };

    function handleCredentialResponse(response: any) {
      // Decode JWT token to get user info
      const credential = response.credential;
      const payload = JSON.parse(atob(credential.split('.')[1]));

      console.log('User signed in:', payload);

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
        // TODO: Send credential to backend for verification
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
