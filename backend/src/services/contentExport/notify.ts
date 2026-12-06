import { ContentExport } from '../../models/ContentExport';
import User from '../../models/User';
import { sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import { contentExportReadyMail } from '../email/templates/contentExport';

/**
 * The "ready" email of a content export, sent once per export: the send is
 * claimed on `emailedAt` first, so a retried job never mails twice. Guest
 * accounts have no real address and get none (the Settings page shows the
 * same download).
 */

export function sizeLabel(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

const dayOf = (d: Date): string => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

export async function sendReadyEmail(id: string): Promise<boolean> {
  const row = await ContentExport.findOneAndUpdate({ _id: id, status: 'ready', emailedAt: { $exists: false } }, { $set: { emailedAt: new Date() } }, { new: true }).lean();
  if (!row) return false;
  const user = await User.findById(row.userId).select('email name provider').lean<{ email?: string; name?: string; provider?: string } | null>();
  if (!user?.email || user.provider === 'guest') return false;
  const covers = row.scope === 'workspace' ? `the workspace "${row.workspaceName ?? 'Workspace'}"` : 'everything you made in Cue';
  const mail = contentExportReadyMail({
    name: user.name || 'there', covers, parts: row.parts.length, links: row.links.length,
    size: sizeLabel(row.totals?.bytes ?? 0), expires: row.expiresAt ? dayOf(row.expiresAt) : 'a week from now',
    link: appUrl('/dashboard/settings?s=privacy#download-content'),
  });
  await sendEmail({ kind: 'content_export_ready', to: user.email, ...mail });
  return true;
}
