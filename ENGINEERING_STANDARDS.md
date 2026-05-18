# StreamOpus Engineering Standards

## 1. Code Style

### Comments
- Write comments only when the **why** is non-obvious: hidden constraints, subtle invariants, workarounds for specific bugs.
- Do not describe what the code does — well-named identifiers already do that.
- No emoji in source code. No decorative separators (`────────`, `========`).
- No task-reference comments (`// added for issue #123`, `// TODO: fix this`).
- One short line max per comment block. No multi-line comment walls.

### Logging
- Use `logger` (from `src/utils/logger.ts`) — never raw `console.log`.
- `logger.info` for significant lifecycle events (server start, job complete).
- `logger.debug` for diagnostic detail — suppressed in production by default.
- `logger.warn` for recoverable anomalies.
- `logger.error` for failures, always include the caught `Error` object as second arg.
- Never log full request bodies, tokens, passwords, or PII.

### Naming
- Files: `camelCase.ts` for utilities/services, `PascalCase.ts` for classes/models.
- Variables/functions: `camelCase`.
- Types/interfaces/classes: `PascalCase`, interfaces prefixed with `I` only on Mongoose documents.
- Constants: `SCREAMING_SNAKE_CASE` for module-level constants, `camelCase` for local.
- No abbreviations unless universally understood (`id`, `url`, `ttl`, `io`).

## 2. TypeScript

- No `any`. Use `unknown` for truly unknown input, then narrow. Cast with `as Type` only at serialization boundaries (Mongoose `_id` → `string`).
- All exported functions must have explicit return types.
- Prefer `interface` for object shapes, `type` for unions and aliases.
- Use `readonly` on properties that are never mutated.
- Avoid non-null assertions (`!`) except where TypeScript cannot infer what the developer knows for certain.

## 3. Error Handling

- Every `catch` block must either re-throw or log with context. Silent catches (`catch {}`) are only acceptable for truly fire-and-forget cleanup operations and must have a comment explaining why.
- Never swallow errors by returning a default value without logging.
- GraphQL resolvers wrap errors in `GraphQLError` with a typed `extensions.code`.
- REST controllers call `next(error)` to delegate to the global error handler.
- Queue workers rethrow so Bull can apply retry/backoff policy.

## 4. File and Function Size

- Files: ≤ 600 lines. Larger files must be split by responsibility.
- Functions: ≤ 60 lines. Extract when a function has more than one clear responsibility.
- One export group per file: one service, one controller, one set of resolvers.

## 5. Environment Configuration

- Every URL, port, hostname, secret, and threshold must come from `process.env`.
- Provide a safe default only for non-sensitive development values (ports, hostnames).
- Never commit `.env` files. Keep `.env.example` up to date.
- Magic numbers must be named constants at the top of the file with a unit in the name (`PRESIGNED_URL_TTL_SECONDS`, `MAX_UPLOAD_RETRIES`).

## 6. API Design

- REST: resource-noun URLs, HTTP verb encodes action (`GET /sessions`, `POST /sessions`, `DELETE /sessions/:id`).
- GraphQL: queries for reads, mutations for writes. Deprecated mutations throw `DEPRECATED` code and point to the REST equivalent.
- All responses include `{ success: boolean }` at the top level for REST. GraphQL errors use the `errors` array.
- Paginate any list endpoint that can grow unbounded.

## 7. Security

- All Socket.IO connections authenticated via JWT middleware (`io.use()`).
- HTTP-only cookies carry access tokens. `localStorage` must not store tokens.
- CORS local-network bypass only in `NODE_ENV !== 'production'`.
- Admin endpoints require both `protect` middleware and an admin-role check.
- Rate limit all auth endpoints.
- Validate MIME type and file size at upload boundaries.

## 8. Project Structure

```
src/
  config/          # DB, Redis, Bull Board, env validation
  controllers/     # Express route handlers (thin — delegate to services)
  graphql/
    resolvers/     # One file per domain (user, session, project, upload)
    typeDefs/      # One file per domain
  middleware/      # Express middleware (auth, logger, error, security)
  models/          # Mongoose models (one file per model)
  queues/          # Bull queue definitions and processors
  routes/          # Express router files (thin — mount controllers)
  services/        # Business logic (one concern per file)
  socket/
    handlers/      # One file per socket domain
  utils/           # Stateless helpers (jwt, logger, validation)
```

## 9. Dead Code Policy

- Delete unused files immediately. Do not comment them out.
- Legacy shim exports (`r2DirectUploadService`, `r2MultipartService`) are temporary bridges — tracked here until callers are migrated, then removed with their source files.
- Deprecated GraphQL mutations throw `DEPRECATED` and are removed once no client calls them.

### Pending Deletions (migrate callers first)
| File | Blocked on |
|------|-----------|
| `services/r2DirectUploadService.ts` | Migrate `uploadResolvers.ts`, `chunkUploadController.ts` to import from `r2Service.ts` directly |
| `services/r2MultipartService.ts` | Migrate `multipartUploadResolvers.ts` to import from `r2Service.ts` directly |
| `services/r2FileManager.ts` | Absorbed into `r2Service.ts` — delete after confirming no remaining imports |

## 10. Queue Standards

- Job interfaces are typed (`interface XxxJob { ... }`).
- All progress events are scoped to `user:<userId>` rooms, never broadcast globally.
- Workers rethrow errors — Bull handles retries.
- Queue event handlers (`on('completed')`, `on('failed')`) use `logger`, not `console`.
