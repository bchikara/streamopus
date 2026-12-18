/**
 * The OpenAPI spec (services/publicApi/openapi.ts) and the mounted /api/v1
 * routes (routes/v1Routes.ts) say the same thing: every route is in the spec
 * with the same method and scope, every spec operation is a route, every
 * scope is used, every $ref resolves, and the spec's webhooks are exactly the
 * events Cue sends.
 *
 *   run:   npx tsx src/services/publicApi/__checks__/openapi-routes.check.ts
 *   needs: redis-server installed (a throwaway one on a free port; loading
 *          the routes loads the publish queue). No database.
 */
import { check, finish, throwawayRedis } from './harness';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/unused' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

type Json = Record<string, unknown>;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function resolveRefs(node: unknown, root: Json, missing: string[]): void {
  if (Array.isArray(node)) { node.forEach((n) => resolveRefs(n, root, missing)); return; }
  if (!node || typeof node !== 'object') return;
  const ref = (node as Json).$ref;
  if (typeof ref === 'string') {
    const target = ref.replace(/^#\//, '').split('/').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Json)[k] : undefined), root);
    if (target === undefined) missing.push(ref);
  }
  Object.values(node as Json).forEach((v) => resolveRefs(v, root, missing));
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  try {
    const { V1_ROUTES, default: router } = await import('../../../routes/v1Routes');
    const { OPENAPI } = await import('../openapi');
    const { API_SCOPES } = await import('../../../utils/apiKeyRules');
    const { WEBHOOK_EVENTS } = await import('../../../utils/webhookRules');
    const paths = OPENAPI.paths as Record<string, Record<string, Json>>;
    const specPath = (p: string) => p.replace(/:(\w+)/g, '{$1}');

    for (const r of V1_ROUTES) {
      const opn = paths[specPath(r.path)]?.[r.method];
      check(Boolean(opn), `route ${r.method.toUpperCase()} ${r.path} is in the spec`);
      if (opn) check(opn['x-scope'] === r.scope, `route ${r.method.toUpperCase()} ${r.path} needs the scope the spec says`, { route: r.scope, spec: opn['x-scope'] });
      if (opn && r.method === 'post') {
        const params = JSON.stringify(opn.parameters ?? []);
        check(params.includes(r.idempotencyRequired ? 'idempotency_key"' : 'idempotency_key_optional'), `POST ${r.path} documents its Idempotency-Key rule`);
      }
    }
    // A POST whose answer carries a `secret` property declares it, so an Idempotency-Key replay never stores it.
    const schemas = ((OPENAPI.components as Json)?.schemas ?? {}) as Json;
    const expand = (node: unknown, depth = 0): string => {
      const text = JSON.stringify(node ?? null);
      if (depth > 3) return text;
      const refs = [...text.matchAll(/#\/components\/schemas\/(\w+)/g)].map((m) => m[1]);
      return text + refs.map((n) => expand(schemas[n], depth + 1)).join('');
    };
    for (const r of V1_ROUTES.filter((x) => x.method === 'post')) {
      const answer = expand(paths[specPath(r.path)]?.post?.responses);
      if (answer.includes('"secret":')) {
        check((r.secretFields ?? []).includes('secret') && answer.includes('"secret_shown":'), `POST ${r.path} declares its secret field and documents secret_shown`, r.secretFields);
      }
    }
    check(V1_ROUTES.some((r) => (r.secretFields ?? []).length > 0), 'at least one route declares secret fields (the webhook endpoint create)');
    const routeKeys = new Set(V1_ROUTES.map((r) => `${r.method} ${specPath(r.path)}`));
    for (const [p, ops] of Object.entries(paths)) {
      for (const m of Object.keys(ops).filter((k) => METHODS.includes(k))) check(routeKeys.has(`${m} ${p}`), `spec ${m.toUpperCase()} ${p} is a route`);
    }

    // What Express actually mounted is the table (no handler added beside it).
    const stack = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack;
    const mounted = stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route?.methods ?? {}).map((m) => `${m} ${specPath(l.route?.path ?? '')}`));
    const expected = [...routeKeys, 'get /openapi.json'];
    check(mounted.length === expected.length && expected.every((k) => mounted.includes(k)), 'the router mounts exactly the routes in the table (plus the spec)', { mounted, expected });

    const used = new Set(V1_ROUTES.map((r) => r.scope).filter(Boolean));
    check(API_SCOPES.every((s) => used.has(s)), 'every scope a key can hold opens at least one route', [...used]);
    const missing: string[] = [];
    resolveRefs(OPENAPI, OPENAPI, missing);
    check(missing.length === 0, 'every $ref in the spec resolves', missing);
    check(OPENAPI.openapi === '3.1.0', 'OpenAPI 3.1');
    const hooks = Object.keys(OPENAPI.webhooks as Json).sort().join();
    check(hooks === [...WEBHOOK_EVENTS].sort().join(), 'spec webhooks = the events Cue sends', hooks);
  } finally {
    redis.kill();
  }
  finish();
}

main().catch((e: Error) => { process.stdout.write(`FAIL crashed: ${e.stack ?? e.message}\n`); process.exit(1); });
