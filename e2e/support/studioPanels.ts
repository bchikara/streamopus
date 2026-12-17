import type { Page } from '@playwright/test';

/** Panels that sit behind the studio rail's More tab (components/studio/SidebarIconRail.tsx), named as their panel titles. */
export type MorePanel = 'Sounds' | 'Mixer' | 'Voice' | 'Polls and Q&A' | 'Attendees' | 'Whiteboard' | 'Live transcript' | 'Stream health';

/**
 * Opens a studio panel that lives in the rail's More menu: clicks the More tab,
 * then the panel by name. Calling it again for the open panel closes it, like
 * clicking a lit rail tab.
 */
export async function openMorePanel(page: Page, name: MorePanel, { timeout }: { timeout?: number } = {}): Promise<void> {
  await page.getByRole('tab', { name: 'More panels' }).first().click({ timeout });
  await page.getByRole('menu', { name: 'More panels' }).getByRole('menuitem', { name, exact: true }).click();
}
