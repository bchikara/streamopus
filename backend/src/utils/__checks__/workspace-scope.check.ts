// Standalone check for where a document belongs (utils/workspaceRoles.ts docHome, scopeFilter, inScope).
//
//   run (from backend/):  npx tsx src/utils/__checks__/workspace-scope.check.ts
//
// Asserts the personal-workspace fallback for data made before workspaces: a show, setup or brand
// kit with no workspaceId belongs to its maker's personal workspace, so it lists there and nowhere
// else; a team's documents list only in that team, whoever made them; and scopeFilter (the Mongo
// filter the list endpoints use) picks exactly what inScope (the rule for one document) says,
// checked with a small evaluator of the filter over sample documents.

import { docHome, inScope, scopeFilter, type OwnedDoc, type ScopeWorkspace } from '../workspaceRoles';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const ana = 'u-ana';
const ben = 'u-ben';
const anaPersonal: ScopeWorkspace<string> = { _id: 'w-ana', ownerId: ana, personal: true };
const benPersonal: ScopeWorkspace<string> = { _id: 'w-ben', ownerId: ben, personal: true };
const team: ScopeWorkspace<string> = { _id: 'w-team', ownerId: ana, personal: false };

const docs: Record<string, OwnedDoc> = {
  anaOld: { userId: ana },
  anaOldNullWs: { userId: ana, workspaceId: null },
  anaNewPersonal: { userId: ana, workspaceId: 'w-ana' },
  benOld: { userId: ben },
  benInAnaPersonal: { userId: ben, workspaceId: 'w-ana' },
  anaInTeam: { userId: ana, workspaceId: 'w-team' },
  benInTeam: { userId: ben, workspaceId: 'w-team' },
};

/** Enough of Mongo's matching for the filters scopeFilter makes: equality (null = missing or null) and $or. */
function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([k, v]) => {
    if (k === '$or') return (v as Array<Record<string, unknown>>).some((f) => matches(doc, f));
    const have = doc[k];
    if (v === null) return have === null || have === undefined;
    return have === v;
  });
}

t('no workspaceId: the maker\'s personal workspace', JSON.stringify(docHome(docs.anaOld)) === JSON.stringify({ kind: 'personal', ownerId: ana }));
t('null workspaceId counts as none', docHome(docs.anaOldNullWs).kind === 'personal');
t('a workspaceId wins over the maker', JSON.stringify(docHome(docs.benInTeam)) === JSON.stringify({ kind: 'workspace', id: 'w-team' }));
t('nothing to go on: belongs nowhere', docHome({}).kind === 'none' && docHome(null).kind === 'none');

const expect: Array<[ScopeWorkspace<string>, string, string[]]> = [
  [anaPersonal, "Ana's personal", ['anaOld', 'anaOldNullWs', 'anaNewPersonal', 'benInAnaPersonal']],
  [benPersonal, "Ben's personal", ['benOld']],
  [team, 'the team', ['anaInTeam', 'benInTeam']],
];
for (const [ws, label, want] of expect) {
  const filter = scopeFilter(ws);
  const byFilter = Object.keys(docs).filter((k) => matches(docs[k] as Record<string, unknown>, filter)).sort();
  const byRule = Object.keys(docs).filter((k) => inScope(ws, docs[k])).sort();
  t(`${label} lists ${want.join(', ')}`, JSON.stringify(byFilter) === JSON.stringify([...want].sort()));
  t(`${label}: the filter and the one-document rule agree`, JSON.stringify(byFilter) === JSON.stringify(byRule));
}
t('old data of Ana never shows in the team, though she owns it', !inScope(team, docs.anaOld));
t('a team filter never falls back to makers', JSON.stringify(scopeFilter(team)) === JSON.stringify({ workspaceId: 'w-team' }));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
