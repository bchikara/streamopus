// Run (from frontend/): node --experimental-strip-types --no-warnings lib/settings/__checks__/sections.check.mjs
// Settings' groups, renamed sections, old ?s= names (emails, help guides, OAuth returns) and the search box.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const S = await import('../sections.ts');
let fail = 0;
const t = (name, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : `  ${x}`)); };

t('groups in order', S.GROUPS.map((g) => g.label).join('|') === 'Workspace|Connections|Meetings|This device|Privacy & AI|Developer', S.GROUPS.map((g) => g.label).join('|'));
t('section ids unique', new Set(S.SECTIONS.map((s) => s.id)).size === S.SECTIONS.length);
t('renamed: Publishing accounts, Meeting tools, Meeting rules', ['Publishing accounts', 'Meeting tools', 'Meeting rules'].every((l) => S.SECTIONS.some((s) => s.label === l)));
t('no old names left', !S.SECTIONS.some((s) => ['Connected accounts', 'Connected tools', 'Meetings'].includes(s.label)));
t('old ?s=connected -> Publishing accounts', S.sectionOf('connected').id === 'publishing');
t('old ?s=connected after a Twitch connect -> Live sources', S.sectionOf('connected', 'twitch').id === 'live');
t('old ?s=tools -> Meeting tools', S.sectionOf('tools').id === 'meeting-tools');
t('old ?s=meetings -> Meeting rules', S.sectionOf('meetings').id === 'meeting-rules');
t('kept ids still open their section', ['account', 'team', 'activity', 'plan', 'security', 'making', 'notifications', 'audio', 'video', 'shortcuts', 'accessibility', 'privacy', 'ai', 'alerts', 'payouts', 'developer'].every((id) => S.sectionOf(id).id === id));
t('unknown -> Account', S.sectionOf('zzz').id === 'account' && S.sectionOf(null).id === 'account');
t('search by section name', S.searchSettings('publishing')[0]?.section.id === 'publishing');
t('search by row name', S.searchSettings('noise').some((h) => h.section.id === 'audio' && h.row === 'Noise suppression'));
t('search by group name', S.searchSettings('this device').length === 4);
t('search: every word must match', S.searchSettings('delete account')[0]?.section.id === 'privacy');
t('Get paid sits in Workspace right after Plan & billing', (() => { const w = S.GROUPS.find((g) => g.id === 'workspace').sections.map((x) => x.id); return w.indexOf('payouts') === w.indexOf('plan') + 1; })());
t('Developer group holds the API keys and webhooks section', S.groupOf('developer').label === 'Developer' && S.searchSettings('api keys')[0]?.section.id === 'developer');
t('AI activity and Voice clones sit in Privacy & AI', S.groupOf('ai-activity').label === 'Privacy & AI' && S.groupOf('voices').label === 'Privacy & AI' && S.searchSettings('undo')[0]?.section.id === 'ai-activity');
t('the no-training promise is findable', S.searchSettings('training')[0]?.section.id === 'privacy');
t('empty search finds nothing', S.searchSettings('  ').length === 0);
t('⌘K entries for every section', S.settingsCommands().length === S.SECTIONS.length && S.settingsCommands().every((c) => c.href.startsWith('/dashboard/settings?s=')));

// Every /dashboard/settings?s=<id> link in the app, help guides, emails and the backend names a section or an alias.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const dirs = ['frontend/components', 'frontend/lib', 'frontend/app', 'backend/src'];
const bad = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(tsx?|mjs)$/.test(e.name)) { for (const m of fs.readFileSync(p, 'utf8').matchAll(/dashboard\/settings\?s=([a-z-]+)/g)) { const id = m[1]; if (!S.SECTIONS.some((s) => s.id === id) && !S.ALIASES[id]) bad.push(`${path.relative(root, p)}: ${id}`); } } } };
for (const d of dirs) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
t('every settings link names a section or an old name', bad.length === 0, bad.join(', '));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
