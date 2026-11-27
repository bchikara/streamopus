// Run: node --experimental-strip-types components/tape/library/repurpose/__checks__/repurpose-text.check.mjs
// The written drafts' pure helpers: file names, Markdown to plain text for the
// .txt download, the X thread split into posts with the 280 limit, labels.
const R = await import('../repurposeText.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

t('file name keeps the take name and kind', R.draftFileName('Weekly: shipping?', 'show-notes', 'md') === 'Weekly shipping - Show notes.md', R.draftFileName('Weekly: shipping?', 'show-notes', 'md'));
t('empty take name falls back', R.draftFileName('  ', 'x-thread', 'txt') === 'Recording - X thread.txt');

const md = '# Bread\n\n## Summary\n\nA **bold** and *soft* loaf.\n\n## Links mentioned\n\n- [breadclub.com](https://breadclub.com) (mentioned at 0:12)\n- [Recipe](https://breadclub.com/r)\n\n\n\nEnd';
const plain = R.markdownToPlain(md);
t('plain text drops markers', plain === 'Bread\n\nSummary\n\nA bold and soft loaf.\n\nLinks mentioned\n\n- https://breadclub.com (mentioned at 0:12)\n- Recipe (https://breadclub.com/r)\n\nEnd', JSON.stringify(plain));
t('snake_case and 2*3 are left alone', R.markdownToPlain('keep my_var and 2*3*4 as is') === 'keep my_var and 2*3*4 as is');

const posts = R.threadPosts(`first 1/3${R.THREAD_SEPARATOR}${'x'.repeat(281)}\n---\n\nthird 3/3\n\n---\n\n`);
t('thread split into posts', posts.length === 3 && posts[0].text === 'first 1/3' && posts[2].text === 'third 3/3');
t('post over 280 flagged', posts[1].over && posts[1].length === 281 && !posts[0].over);

t('source lines', R.sourceLine('starter', false).includes('without AI') && R.sourceLine('ai', true).includes('edited by you'));
const now = new Date('2026-11-27T15:00:00');
t('version label today', R.versionLabel(new Date('2026-11-27T14:05:00').toISOString(), 'owner', now) === 'Today 14:05 · You', R.versionLabel(new Date('2026-11-27T14:05:00').toISOString(), 'owner', now));
t('every kind has a label', R.KINDS.length === 5 && R.KINDS.every((k) => R.kindLabel(k.id) === k.label));

if (fail) { process.stdout.write(`${fail} failed\n`); process.exit(1); }
process.stdout.write('repurpose-text: all passed\n');
