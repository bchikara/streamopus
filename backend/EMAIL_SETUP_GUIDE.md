# Gmail Email Setup Guide for Opus

This guide will help you configure Gmail with Nodemailer for sending verification emails.

## Prerequisites

- A Gmail account
- 2-Factor Authentication (2FA) enabled on your Gmail account

## Step 1: Enable 2-Factor Authentication

If you haven't already enabled 2FA:

1. Go to https://myaccount.google.com/security
2. Click on "2-Step Verification"
3. Follow the steps to enable it

**Note:** App Passwords are only available if you have 2FA enabled.

## Step 2: Generate Gmail App Password

1. Go to https://myaccount.google.com/apppasswords
   - Or navigate to: Google Account → Security → 2-Step Verification → App passwords

2. You may be asked to sign in again

3. In the "Select app" dropdown:
   - Choose "Mail"

4. In the "Select device" dropdown:
   - Choose "Other (Custom name)"
   - Enter "Opus Backend"

5. Click "Generate"

6. Google will show you a 16-character password like: `abcd efgh ijkl mnop`

7. **Copy this password** (you won't be able to see it again)

## Step 3: Update Backend Environment Variables

1. Open `/backend/.env` file

2. Update these three variables:

```env
EMAIL_USER=your-email@gmail.com
EMAIL_APP_PASSWORD=abcdefghijklmnop
EMAIL_FROM=your-email@gmail.com
```

**Important:**
- `EMAIL_USER`: Your full Gmail address (e.g., john.doe@gmail.com)
- `EMAIL_APP_PASSWORD`: The 16-digit password WITHOUT spaces
- `EMAIL_FROM`: Can be the same as EMAIL_USER, or a custom name like "Opus <your-email@gmail.com>"

### Example Configuration:

```env
EMAIL_USER=john.doe@gmail.com
EMAIL_APP_PASSWORD=abcdefghijklmnop
EMAIL_FROM=Opus <john.doe@gmail.com>
```

## Step 4: Test the Email System

### Option 1: Using the Signup Flow

1. Make sure your backend is running:
   ```bash
   cd backend
   npm run dev
   ```

2. Make sure MongoDB is running

3. Go to the frontend and sign up with a real email address

4. Check your email inbox for the verification email from Opus

### Option 2: Test Email Sending Directly

Create a test script:

```bash
cd backend
cat > test-email.js << 'SCRIPT'
require('dotenv').config();
const { sendVerificationEmail } = require('./dist/services/emailService');

const testEmail = async () => {
  try {
    console.log('Sending test email...');
    console.log('From:', process.env.EMAIL_USER);
    console.log('To:', process.env.EMAIL_USER); // Send to yourself
    
    await sendVerificationEmail(
      process.env.EMAIL_USER,
      'Test User',
      'test-token-123'
    );
    
    console.log('✅ Email sent successfully!');
    console.log('Check your inbox:', process.env.EMAIL_USER);
  } catch (error) {
    console.error('❌ Email send failed:', error.message);
  }
  process.exit();
};

testEmail();
SCRIPT

# Build and run the test
npm run build
node test-email.js
```

## Troubleshooting

### Error: "Invalid login: 535-5.7.8 Username and Password not accepted"

**Solutions:**
1. Make sure 2FA is enabled on your Google account
2. Regenerate a new App Password
3. Copy the password without spaces
4. Make sure you're using the App Password, not your regular Gmail password

### Error: "Missing credentials for 'PLAIN'"

**Solution:** 
- Check that `EMAIL_USER` and `EMAIL_APP_PASSWORD` are set in `.env`
- Make sure there are no extra spaces in the values

### Email not arriving

**Check:**
1. Spam/Junk folder
2. Gmail "All Mail" folder
3. Backend console logs for sending confirmation
4. Try sending to a different email address

### "Less secure app access" message

**Note:** You don't need to enable "Less secure app access" when using App Passwords. App Passwords are the secure, recommended way.

## Email Template Customization

The email template is defined in `/backend/src/services/emailService.ts`

You can customize:
- Email colors
- Logo/branding
- Text content
- Button styles

Just edit the `html` variable in the `sendVerificationEmail` function.

## Security Best Practices

1. ✅ **Never commit `.env` file** to version control
2. ✅ Use different App Passwords for different applications
3. ✅ Revoke App Passwords you're not using
4. ✅ In production, use a dedicated email service (SendGrid, AWS SES, etc.)
5. ✅ For production, use a custom domain email (noreply@yourdomain.com)

## Managing App Passwords

To view/revoke App Passwords:
1. Go to https://myaccount.google.com/apppasswords
2. You'll see all your generated App Passwords
3. Click "Remove" next to any you want to revoke

## Production Recommendations

For production, consider:

1. **Custom Domain Email**: Use your own domain (e.g., noreply@opus.com)
2. **Dedicated Email Service**: 
   - SendGrid (99k emails/month free tier)
   - Amazon SES (62k emails/month free for 1 year)
   - Mailgun, Postmark, etc.
3. **Email Tracking**: Add open/click tracking
4. **Email Queue**: Use a queue system for sending emails asynchronously
5. **Rate Limiting**: Implement rate limiting to avoid spam complaints

## Support

If you encounter issues:
1. Check the backend console logs
2. Verify all environment variables are set correctly
3. Try regenerating the App Password
4. Test with a simple script first before using in the full application

---

**Ready to test?** Just update your `.env` file and restart your backend server!
