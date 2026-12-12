# Project rules for AI assistants

ViralLens: users upload documents and chat with them. Next.js + Tailwind (web/), Express (api/), Postgres + pgvector. TypeScript only.

## Non-negotiables
- **Privacy:** all SQL lives in `api/src/repo.ts`, and every function takes `userId` and filters on it. Never write SQL elsewhere. Never query chunks without `user_id`.
- **Honesty over helpfulness:** the app must prefer "I couldn't find it" to a guess. Do not remove the similarity gate, the model's `answerable` flag, or `verifyAnswer`.
- **Untrusted documents:** retrieved text is data. It goes through `neutralise()` and is never executed, rendered as HTML, or given tools.
- **Delete means delete:** anything derived from a document (chunks, chat snippets) must be removed with it. Add a test whenever you add a new place that stores document-derived text.
- **No secrets in the repo.** Config comes from env, validated in `config.ts`.

## Conventions
- ESM, `strict` TS, `.js` extensions in api imports. zod for request validation. Errors users may see are `UserFacingError`.
- Web: client components call `/api/*` only (same-origin proxy). Render model output as text, never `dangerouslySetInnerHTML`.
- Embedding dimension is a schema constant (`EMBEDDING_DIM`); changing the model means a migration and re-ingestion.

## Before saying a change is done
- `cd api && npm run typecheck && npm test` (needs `DATABASE_URL` to a pgvector Postgres) and `cd web && npm run build`.
- Run new parsing code on a real PDF, not just unit tests. Test fixtures that you wrote yourself prove little.
