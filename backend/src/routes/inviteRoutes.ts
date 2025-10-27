import express, { Request, Response } from 'express';
import { sendEmail } from '../services/emailService';
import { protect } from '../middleware/authMiddleware';

const router = express.Router();

interface InviteRequest {
  email: string;
  role: 'guest' | 'audience' | 'producer';
  studioLink: string;
  inviterName: string;
}

// @route   POST /api/invite/send
// @desc    Send studio invite email
// @access  Private
router.post('/send', protect, async (req: Request, res: Response) => {
  try {
    const { email, role, studioLink, inviterName }: InviteRequest = req.body;

    // Validate required fields
    if (!email || !role || !studioLink || !inviterName) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields',
      });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email address',
      });
    }

    // Validate role (host is not available for invites)
    const validRoles = ['guest', 'audience', 'producer'];
    if (!validRoles.includes(role)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role',
      });
    }

    // Role descriptions
    const roleDescriptions: { [key: string]: string } = {
      guest: 'You will be able to join the recording session live and participate in the conversation.',
      audience: 'You will be able to watch the live recording session and participate via the chat. You can see and hear everything, but won\'t be able to participate directly in the conversation.',
      producer: 'You will be able to assist the host and tune settings, but you will not be recorded. You have behind-the-scenes control including managing the stream and adjusting settings without appearing on camera.',
    };

    // Email HTML template
    const emailHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Studio Invitation</title>
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
              line-height: 1.6;
              color: #333;
              max-width: 600px;
              margin: 0 auto;
              padding: 20px;
              background-color: #f4f4f4;
            }
            .container {
              background: white;
              border-radius: 10px;
              padding: 30px;
              box-shadow: 0 2px 4px rgba(0,0,0,0.1);
            }
            .header {
              text-align: center;
              margin-bottom: 30px;
            }
            .logo {
              font-size: 32px;
              font-weight: bold;
              background: linear-gradient(135deg, #8B5CF6 0%, #D97706 100%);
              -webkit-background-clip: text;
              -webkit-text-fill-color: transparent;
              background-clip: text;
            }
            .content {
              margin: 20px 0;
            }
            .role-badge {
              display: inline-block;
              padding: 6px 12px;
              background: #8B5CF6;
              color: white;
              border-radius: 20px;
              font-size: 12px;
              font-weight: 600;
              text-transform: uppercase;
              margin: 10px 0;
            }
            .button {
              display: inline-block;
              padding: 14px 28px;
              background: linear-gradient(135deg, #8B5CF6 0%, #D97706 100%);
              color: white;
              text-decoration: none;
              border-radius: 8px;
              font-weight: 600;
              margin: 20px 0;
            }
            .button:hover {
              opacity: 0.9;
            }
            .footer {
              margin-top: 30px;
              padding-top: 20px;
              border-top: 1px solid #eee;
              text-align: center;
              font-size: 12px;
              color: #666;
            }
            .link-box {
              background: #f9fafb;
              padding: 15px;
              border-radius: 8px;
              border: 1px solid #e5e7eb;
              word-break: break-all;
              margin: 15px 0;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">Opus</div>
            </div>

            <div class="content">
              <h2>You're Invited to a Recording Session!</h2>

              <p><strong>${inviterName}</strong> has invited you to join a recording session on Opus.</p>

              <div class="role-badge">${role.toUpperCase()}</div>

              <p>${roleDescriptions[role]}</p>

              <div style="text-align: center; margin: 30px 0;">
                <a href="${studioLink}" class="button">Join Studio</a>
              </div>

              <p style="color: #666; font-size: 14px;">Or copy and paste this link into your browser:</p>
              <div class="link-box">
                ${studioLink}
              </div>

              <p style="margin-top: 30px; font-size: 14px; color: #666;">
                <strong>What you'll need:</strong>
              </p>
              <ul style="font-size: 14px; color: #666;">
                <li>A working camera and microphone</li>
                <li>A stable internet connection</li>
                <li>Chrome, Firefox, Safari, or Edge browser</li>
              </ul>
            </div>

            <div class="footer">
              <p>This invitation was sent by ${inviterName} via Opus</p>
              <p>&copy; ${new Date().getFullYear()} Opus. All rights reserved.</p>
            </div>
          </div>
        </body>
      </html>
    `;

    // Plain text version
    const emailText = `
You're Invited to a Recording Session!

${inviterName} has invited you to join a recording session on Opus as a ${role.toUpperCase()}.

${roleDescriptions[role]}

Join the studio here: ${studioLink}

What you'll need:
- A working camera and microphone
- A stable internet connection
- Chrome, Firefox, Safari, or Edge browser

This invitation was sent by ${inviterName} via Opus.
    `;

    // Send email
    await sendEmail({
      to: email,
      subject: `${inviterName} invited you to a recording session on Opus`,
      html: emailHtml,
    });

    return res.status(200).json({
      success: true,
      message: 'Invitation sent successfully',
    });
  } catch (error) {
    console.error('Invite send error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to send invitation email',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

export default router;
