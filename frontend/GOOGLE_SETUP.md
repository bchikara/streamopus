# Google One Tap Setup Guide

Google One Tap provides a seamless sign-in experience, automatically showing users their Google profile without clicking. This is the "Sign in as [Your Name]" prompt you see on many modern websites.

## Setup Steps

### 1. Create a Google Cloud Project

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select an existing one
3. Name it "Opus" or similar

### 2. Enable Google Identity Services

1. In your Google Cloud project, go to **APIs & Services** > **Library**
2. Search for "Google Identity"
3. Click on **"Google Identity Services"** or **"Google Sign-In"**
4. Click **"Enable"**

### 3. Configure OAuth Consent Screen

1. Go to **APIs & Services** > **OAuth consent screen**
2. Choose **External** user type (or Internal if for organization only)
3. Fill in the required fields:
   - **App name**: Opus
   - **User support email**: Your email
   - **App logo**: Upload Opus logo (optional)
   - **Developer contact**: Your email
4. Add scopes (click "Add or Remove Scopes"):
   - `userinfo.email`
   - `userinfo.profile`
   - `openid`
5. Add test users if in testing mode
6. Save and continue

### 4. Create OAuth 2.0 Credentials

1. Go to **APIs & Services** > **Credentials**
2. Click **"Create Credentials"** > **"OAuth client ID"**
3. Choose **"Web application"**
4. Configure:
   - **Name**: Opus Web Client
   - **Authorized JavaScript origins**:
     - `http://localhost:3000` (for development)
     - `http://localhost` (for development)
     - `https://yourdomain.com` (for production)
   - **Authorized redirect URIs**: (Can leave empty for One Tap)
5. Click **"Create"**
6. **Copy the Client ID** - it will look like: `123456789-abcdefg.apps.googleusercontent.com`

### 5. Add Client ID to Your App

1. Open `/Users/vipul/Desktop/Project/Opus/frontend/app/components/GoogleOneTap.tsx`
2. Find this line:
   ```typescript
   client_id: 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com',
   ```
3. Replace `YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com` with your actual Client ID
4. Save the file

### 6. Test the Integration

1. Make sure your dev server is running: `npm run dev`
2. Visit `http://localhost:3000`
3. You should see the Google One Tap prompt appear automatically in the top-right corner
4. If you're signed into Google, it will show "Sign in as [Your Name]"
5. Click to sign in and test the flow

## How It Works

### User Flow

1. **User visits your website** (while signed into Google)
2. **Google One Tap automatically appears** - No clicking required!
3. **User sees their profile**: "Sign in as Vipul Chikara"
4. **User clicks to confirm** - Single click to sign in
5. **Your app receives JWT token** with user info (email, name, picture)
6. **User is redirected to dashboard**

### What You Get

When a user signs in, you receive:
```javascript
{
  email: "vipul@example.com",
  name: "Vipul Chikara",
  picture: "https://lh3.googleusercontent.com/...",
  sub: "unique-google-id",
  credential: "JWT_TOKEN_HERE"
}
```

### Backend Integration (TODO)

The JWT credential should be sent to your backend for verification:

```typescript
// Example backend endpoint
POST /api/auth/google
{
  "credential": "JWT_TOKEN"
}

// Backend should verify the token with Google
// Then create a session and return auth cookies
```

## Configuration Options

You can customize the behavior in `GoogleOneTap.tsx`:

```typescript
{
  client_id: 'YOUR_CLIENT_ID',
  callback: handleCredentialResponse,
  auto_select: false,              // Set to true to auto-sign-in returning users
  cancel_on_tap_outside: true,     // Dismiss prompt when clicking outside
  context: 'signin',               // or 'signup', 'use'
  ux_mode: 'popup',                // or 'redirect'
  itp_support: true,               // Enable for Safari
}
```

## Troubleshooting

### Prompt Not Showing?

1. **Check browser console** for errors
2. **Verify Client ID** is correct
3. **Check authorized origins** include your current URL
4. **Clear cookies** - One Tap won't show if recently dismissed
5. **Try incognito mode** - Helps isolate cookie/cache issues

### "Not Displayed" Reasons

Common reasons Google One Tap might not display:
- User already signed in to your app
- User dismissed it recently (cooldown period)
- User opted out of One Tap
- Browser doesn't support it (check console)
- Invalid Client ID or domain not authorized

### Testing Multiple Accounts

1. Use **Chrome profiles** to test different Google accounts
2. Use **incognito mode** for fresh sessions
3. Add multiple test users in OAuth consent screen

## Security Best Practices

1. **Always verify JWT on backend** - Never trust the client
2. **Use HTTPS in production** - Required for One Tap
3. **Implement CSRF protection** - Add state parameter
4. **Set up proper CORS** - Restrict allowed origins
5. **Store tokens securely** - Use HTTP-only cookies

## Production Checklist

Before going live:

- [ ] Replace test Client ID with production ID
- [ ] Add production domain to authorized origins
- [ ] Publish OAuth consent screen (remove testing mode)
- [ ] Implement backend JWT verification
- [ ] Set up proper session management
- [ ] Add analytics to track sign-in rates
- [ ] Test on multiple browsers and devices
- [ ] Implement fallback for browsers without One Tap support

## Resources

- [Google Identity Documentation](https://developers.google.com/identity/gsi/web)
- [One Tap Implementation Guide](https://developers.google.com/identity/gsi/web/guides/overview)
- [JWT Verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
- [Best Practices](https://developers.google.com/identity/gsi/web/guides/best-practices)

## Support

If you encounter issues:
1. Check [Stack Overflow](https://stackoverflow.com/questions/tagged/google-signin)
2. Review [Google's troubleshooting guide](https://developers.google.com/identity/gsi/web/guides/troubleshoot)
3. Check browser console for detailed error messages
