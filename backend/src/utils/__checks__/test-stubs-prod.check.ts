// Test-only switches can never turn on in production (security review of agent-panel, 2026-12-20).
//
//   run (from backend/):  npx tsx src/utils/__checks__/test-stubs-prod.check.ts
//
// Asserts: with NODE_ENV=production, AGENT_FAKE_MODEL=1, SOCIAL_STUB=1 and BILLING_STUB=1 all parse
// false (config/envGroups: `!IS_PROD && bool(...)`). The deploy runbook check
// (scripts/deploy/__checks__/deploy-env.check.mjs) separately fails a production env file that sets them.
// Pure: sets its own process env before the config modules load; reads no .env value it asserts on.

process.env.NODE_ENV = 'production';
process.env.AGENT_FAKE_MODEL = '1';
process.env.SOCIAL_STUB = '1';
process.env.BILLING_STUB = '1';
// The production-only required settings of the two groups read here.
process.env.TRANSCRIPTION_WEBHOOK_SECRET ??= 'check-only-webhook-secret';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

async function main(): Promise<void> {
  const { IS_PROD } = await import('../../config/envGroups/mode');
  const { aiEnv } = await import('../../config/envGroups/ai');
  const { socialEnv } = await import('../../config/envGroups/social');
  t('the check runs as production', IS_PROD);
  t('AGENT_FAKE_MODEL=1 is ignored in production', aiEnv.AGENT_FAKE_MODEL === false);
  t('BILLING_STUB=1 is ignored in production', aiEnv.BILLING_STUB === false);
  t('SOCIAL_STUB=1 is ignored in production', socialEnv.SOCIAL_STUB === false);
}

main()
  .then(() => {
    process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  })
  .catch((error: unknown) => { process.stdout.write(`FAIL test-stubs-prod crashed: ${String(error)}\n`); process.exit(1); });
