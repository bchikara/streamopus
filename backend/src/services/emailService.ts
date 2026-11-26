import nodemailer from 'nodemailer';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { isReservedTestAddress, writeOutbox, type OutgoingEmail } from './emailOutbox';

type EmailOptions = OutgoingEmail;

/** The From address, also the calendar event's organizer. */
export const senderAddress = (): string => process.env.EMAIL_FROM || env.EMAIL_USER || env.EMAIL_FROM;

// Create Gmail transporter using SMTP
const createTransporter = () => {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: env.EMAIL_USER,
      pass: env.EMAIL_APP_PASSWORD, // Gmail App Password
    },
  });
};

/**
 * Every email goes through here. EMAIL_MODE=outbox writes it to the local
 * outbox (services/emailOutbox.ts) and sends nothing. In sending mode an
 * address on a reserved test domain (example.test, *.invalid) is refused
 * before SMTP, so a test that forgot the outbox still cannot mail anyone.
 */
export const sendEmail = async ({ to, subject, html, text, replyTo, icalEvent, attachments }: EmailOptions) => {
  if (env.EMAIL_MODE === 'outbox') {
    const saved = writeOutbox(env.EMAIL_OUTBOX_DIR, { to, subject, html, ...(text ? { text } : {}), ...(replyTo ? { replyTo } : {}), ...(icalEvent ? { icalEvent } : {}), ...(attachments?.length ? { attachments } : {}) });
    logger.debug('Email written to the outbox', { id: saved.id });
    return { success: true, messageId: saved.id };
  }
  if (isReservedTestAddress(to)) {
    logger.warn('Refused to email a reserved test address (set EMAIL_MODE=outbox for tests)');
    throw new Error('Failed to send email');
  }
  try {
    const transporter = createTransporter();

    const mailOptions = {
      from: senderAddress(),
      to,
      subject,
      html,
      ...(text ? { text } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(icalEvent ? { icalEvent } : {}),
      ...(attachments?.length ? { attachments } : {}),
    };

    const info = await transporter.sendMail(mailOptions);
    logger.debug('Email sent', { messageId: info.messageId });
    return { success: true, messageId: info.messageId };
  } catch (error) {
    logger.error('Email send error:', error as Error);
    throw new Error('Failed to send email');
  }
};

export const sendVerificationEmail = async (
  email: string,
  name: string,
  token: string
) => {
  const verificationUrl = `${process.env.FRONTEND_URL}/verify/${token}`;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        body {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
          background-color: #0F172A;
          color: #ffffff;
          padding: 40px 20px;
          margin: 0;
        }
        .container {
          max-width: 600px;
          margin: 0 auto;
          background: linear-gradient(135deg, rgba(30, 41, 59, 0.7), rgba(15, 23, 42, 0.8));
          border-radius: 24px;
          padding: 40px;
          border: 1px solid rgba(255, 255, 255, 0.1);
        }
        .logo {
          text-align: center;
          margin-bottom: 32px;
        }
        .gradient-text {
          background: linear-gradient(135deg, #7C3AED 0%, #F59E0B 100%);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          background-clip: text;
          font-size: 32px;
          font-weight: bold;
        }
        h1 {
          color: #ffffff;
          font-size: 28px;
          margin-bottom: 16px;
        }
        p {
          color: #cbd5e1;
          line-height: 1.6;
          margin-bottom: 24px;
        }
        .button {
          display: inline-block;
          background: linear-gradient(135deg, #7C3AED 0%, #8B5CF6 100%);
          color: #ffffff;
          text-decoration: none;
          padding: 16px 48px;
          border-radius: 12px;
          font-weight: 600;
          margin: 24px 0;
        }
        .footer {
          margin-top: 40px;
          padding-top: 24px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
          color: #94a3b8;
          font-size: 14px;
          text-align: center;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="logo">
          <div class="gradient-text">Opus</div>
        </div>

        <h1>Welcome to Opus, ${name}! 🎉</h1>

        <p>
          Thank you for signing up! We're excited to have you join thousands of creators who are making amazing content with Opus.
        </p>

        <p>
          To get started, please verify your email address by clicking the button below:
        </p>

        <div style="text-align: center;">
          <a href="${verificationUrl}" class="button">
            Verify Email Address
          </a>
        </div>

        <p>
          Or copy and paste this link into your browser:
        </p>
        <p style="color: #7C3AED; word-break: break-all;">
          ${verificationUrl}
        </p>

        <p>
          This link will expire in 24 hours for security reasons.
        </p>

        <div class="footer">
          <p>
            If you didn't create an account with Opus, please ignore this email.
          </p>
          <p>
            © 2025 Opus. All rights reserved.
          </p>
        </div>
      </div>
    </body>
    </html>
  `;

  return sendEmail({
    to: email,
    subject: 'Verify Your Opus Account',
    html,
  });
};

export const sendPasswordResetEmail = async (
  email: string,
  name: string,
  token: string
) => {
  const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${token}`;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        body {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
          background-color: #0F172A;
          color: #ffffff;
          padding: 40px 20px;
          margin: 0;
        }
        .container {
          max-width: 600px;
          margin: 0 auto;
          background: linear-gradient(135deg, rgba(30, 41, 59, 0.7), rgba(15, 23, 42, 0.8));
          border-radius: 24px;
          padding: 40px;
          border: 1px solid rgba(255, 255, 255, 0.1);
        }
        .logo {
          text-align: center;
          margin-bottom: 32px;
        }
        .gradient-text {
          background: linear-gradient(135deg, #7C3AED 0%, #F59E0B 100%);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          background-clip: text;
          font-size: 32px;
          font-weight: bold;
        }
        h1 {
          color: #ffffff;
          font-size: 28px;
          margin-bottom: 16px;
        }
        p {
          color: #cbd5e1;
          line-height: 1.6;
          margin-bottom: 24px;
        }
        .button {
          display: inline-block;
          background: linear-gradient(135deg, #7C3AED 0%, #8B5CF6 100%);
          color: #ffffff;
          text-decoration: none;
          padding: 16px 48px;
          border-radius: 12px;
          font-weight: 600;
          margin: 24px 0;
        }
        .warning {
          background: rgba(245, 158, 11, 0.1);
          border-left: 4px solid #F59E0B;
          padding: 16px;
          border-radius: 8px;
          margin: 24px 0;
        }
        .footer {
          margin-top: 40px;
          padding-top: 24px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
          color: #94a3b8;
          font-size: 14px;
          text-align: center;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="logo">
          <div class="gradient-text">Opus</div>
        </div>

        <h1>Reset Your Password 🔐</h1>

        <p>
          Hi ${name},
        </p>

        <p>
          We received a request to reset your password for your Opus account. Click the button below to create a new password:
        </p>

        <div style="text-align: center;">
          <a href="${resetUrl}" class="button">
            Reset Password
          </a>
        </div>

        <p>
          Or copy and paste this link into your browser:
        </p>
        <p style="color: #7C3AED; word-break: break-all;">
          ${resetUrl}
        </p>

        <div class="warning">
          <p style="margin: 0;">
            ⚠️ This link will expire in 1 hour for security reasons.
          </p>
        </div>

        <p>
          If you didn't request a password reset, please ignore this email or contact support if you have concerns.
        </p>

        <div class="footer">
          <p>
            For security reasons, this password reset link will only work once.
          </p>
          <p>
            © 2025 Opus. All rights reserved.
          </p>
        </div>
      </div>
    </body>
    </html>
  `;

  return sendEmail({
    to: email,
    subject: 'Reset Your Opus Password',
    html,
  });
};
