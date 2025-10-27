# Environment Variables Setup

This guide will help you configure the environment variables for Opus.

## Quick Start

1. **Open `.env.local`** in your favorite editor
2. **Update the values** with your actual credentials
3. **Restart the dev server** (if running)

## Required Variables

### Google OAuth (For One Tap Sign-In)

```bash
NEXT_PUBLIC_GOOGLE_CLIENT_ID=YOUR_ACTUAL_CLIENT_ID.apps.googleusercontent.com
```

**How to get it:**
1. Go to https://console.cloud.google.com/
2. Create a project (or select existing)
3. Navigate to **APIs & Services** > **Credentials**
4. Click **Create Credentials** > **OAuth client ID**
5. Choose **Web application**
6. Add authorized JavaScript origins:
   - `http://localhost:3000`
   - `http://localhost`
7. Copy the Client ID and paste it into `.env.local`

**Detailed guide:** See `GOOGLE_SETUP.md` for complete setup instructions

### Application URLs

```bash
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_APP_NAME=Opus
```

- Change `NEXT_PUBLIC_APP_URL` to your production domain when deploying
- `NEXT_PUBLIC_APP_NAME` is used throughout the app

## Optional Variables (For Future Features)

### Backend API

```bash
NEXT_PUBLIC_API_URL=http://localhost:8000
API_SECRET_KEY=your-secret-key-here
```

### Database

```bash
DATABASE_URL=postgresql://user:password@localhost:5432/opus
```

### Authentication

```bash
JWT_SECRET=your-jwt-secret
SESSION_SECRET=your-session-secret
```

### Analytics

```bash
NEXT_PUBLIC_GA_ID=G-XXXXXXXXXX              # Google Analytics
NEXT_PUBLIC_MIXPANEL_TOKEN=your-token       # Mixpanel
```

### Error Tracking

```bash
NEXT_PUBLIC_SENTRY_DSN=your-sentry-dsn      # Sentry
```

### Payments

```bash
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_SECRET_KEY=sk_test_...
```

### Cloud Storage (AWS S3)

```bash
AWS_ACCESS_KEY_ID=your-access-key
AWS_SECRET_ACCESS_KEY=your-secret-key
AWS_S3_BUCKET=opus-recordings
AWS_REGION=us-east-1
```

### Email (SendGrid)

```bash
SENDGRID_API_KEY=your-sendgrid-key
SENDGRID_FROM_EMAIL=noreply@opus.com
```

### Video/SMS (Twilio)

```bash
TWILIO_ACCOUNT_SID=your-account-sid
TWILIO_AUTH_TOKEN=your-auth-token
TWILIO_API_KEY=your-api-key
TWILIO_API_SECRET=your-api-secret
```

## Environment Variable Naming Convention

- **`NEXT_PUBLIC_*`** - Exposed to the browser (client-side)
- **No prefix** - Server-side only (never sent to browser)

⚠️ **Important:** Never put sensitive secrets in `NEXT_PUBLIC_*` variables!

## Files Overview

- **`.env.local`** - Your actual secrets (NEVER commit this!)
- **`.env.example`** - Template for others (safe to commit)
- **`.gitignore`** - Ensures `.env.local` is not committed

## Testing Your Setup

After editing `.env.local`:

1. **Restart the dev server:**
   ```bash
   npm run dev
   ```

2. **Check the browser console** for any warnings

3. **Test Google One Tap:**
   - Visit http://localhost:3000
   - You should see the Google sign-in prompt
   - If not, check the console for error messages

## Troubleshooting

### "Client ID not configured" warning

- Make sure you've replaced `YOUR_GOOGLE_CLIENT_ID` with your actual ID
- Restart the dev server after editing `.env.local`
- Check for typos in the variable name

### Changes not taking effect

- **Restart the dev server** - Environment variables are loaded at startup
- **Clear browser cache** - Sometimes cached
- **Hard refresh** - Cmd+Shift+R (Mac) or Ctrl+Shift+R (Windows)

### Variables not loading

- Check the variable name starts with `NEXT_PUBLIC_` for client-side use
- Verify there are no spaces around the `=` sign
- Make sure the file is named exactly `.env.local`

## Production Deployment

When deploying to production (Vercel, Netlify, etc.):

1. **Add environment variables** in your hosting platform's dashboard
2. **Update URLs** to your production domain
3. **Use production credentials** (not test/development keys)
4. **Never commit** `.env.local` to git
5. **Keep `.env.example`** updated for your team

### Vercel Example

```bash
# In Vercel dashboard > Settings > Environment Variables
NEXT_PUBLIC_GOOGLE_CLIENT_ID=your-production-client-id
NEXT_PUBLIC_APP_URL=https://opus.com
# ... add all other variables
```

## Security Best Practices

✅ **DO:**
- Use different credentials for dev/staging/production
- Rotate secrets regularly
- Use environment variables for all sensitive data
- Keep `.env.local` in `.gitignore`

❌ **DON'T:**
- Commit `.env.local` to git
- Share secrets in Slack/email
- Use production credentials in development
- Put secrets in client-side code

## Need Help?

- **Google OAuth:** See `GOOGLE_SETUP.md`
- **General questions:** Check Next.js environment variables docs
- **Issues:** Open an issue on GitHub

---

**Ready to start?** Open `.env.local` and add your Google Client ID!
