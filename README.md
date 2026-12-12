# ViralLens: chat with your documents

Sign up, upload your own documents, ask questions in plain language. Every answer shows the exact passage
(document + page) it came from, and when your documents don't contain the answer you are told so instead of
getting a guess.

TypeScript throughout: **Next.js + Tailwind** frontend, **Express** backend, **Postgres + pgvector** for
everything stored. Retrieval-augmented generation is built from scratch (no RAG framework, no template).

## Run it

You need Docker and an Anthropic API key.

```bash
./scripts/init-env.sh sk-ant-...     # creates .env with random JWT/DB secrets and your key
docker compose up --build            # first build downloads the embedding model (~25 MB) into the image
```

Open <http://localhost:3000>, create an account, upload something, ask a question.
`samples/` has files to try: a PDF with tables, a handbook, and a document containing a prompt-injection attempt
(see "Try to break it" below).

Without Docker: run Postgres with the `vector` extension, copy `.env.example` to `.env`, then
`cd api && npm i && npm run dev` and `cd web && npm i && npm run dev` (the web app proxies `/api/*` to
`http://localhost:4000`).

Tests (need a Postgres with pgvector; compose exposes one on `127.0.0.1:5433`):

```bash
cd api && DATABASE_URL=postgres://viralens:<POSTGRES_PASSWORD from .env>@127.0.0.1:5433/viralens npm test
```

## How it works

```
upload ─► parse (per page, tables kept as | rows |) ─► chunk (≤800 chars, never across pages)
       ─► embed locally (MiniLM, 384-d) ─► Postgres: chunks + vectors + full-text index

question ─► embed ─► vector search ┐
                  └► keyword search ┴► rank fusion ─► top 6 chunks
         ─► best similarity too low? ─► "couldn't find it" (no LLM call)
         ─► Claude, told to answer ONLY from the excerpts, cite every claim as [n], and say "not answerable" otherwise
         ─► server verifies every [n] points at an excerpt it actually sent; otherwise the answer is discarded
         ─► UI shows the answer with numbered sources and the stored passage text
```

## How each concern from the brief is handled

| What users said | What I did |
|---|---|
| A wrong answer is worse than no answer; show where it came from | Three gates: (1) similarity threshold refuses before the LLM is called; (2) the model may declare "not answerable"; (3) the server rejects any answer with no citations or with a citation to an excerpt that wasn't sent. Sources show the **stored** passage, not the model's paraphrase of it. |
| My documents are private | All data access goes through `api/src/repo.ts`; every function takes `userId` and puts it in the `WHERE`. Chunks carry `user_id` too, enforced equal to the document's owner by a composite foreign key. Retrieval searches are exact and filtered, so one user's data can't even rank for another. Tests try to read and delete across users. |
| Newer versions of a document | Uploading a file with the same name creates version N+1. It is invisible until fully processed; then one transaction publishes it and deletes the old version. The old version keeps answering until the swap, and a failed new version leaves the old one intact. Answers that quoted the old version are flagged "based on an older version". Re-uploading identical bytes is rejected. |
| Long PDFs full of tables | pdf.js text with positions → lines → columns detected by **alignment across rows**, emitted as `\| a \| b \|` rows. Chunks never split a row; long tables split between rows and repeat the header. Page numbers are kept for citations. |
| Documents written by other people | Document text is treated as untrusted data: wrapped in tags the document can't close, with a system prompt that says to ignore instructions inside excerpts. The model has no tools, so there is nothing for an injected instruction to *do*. Output is rendered as plain React text, never HTML. The citation check means an injected "answer" with no real support is dropped. |
| When I delete something, it's gone | Deleting a document removes its chunks and embeddings and every chat turn that quoted it (including stale turns from older versions), in one transaction. Deleting the account cascades everything. Originals are never stored, only extracted text. |

## Decisions and trade-offs

- **One database for everything (Postgres + pgvector).** Per-user filtering, cascade deletes and version swaps are
  single transactions. A separate vector DB would make "delete means gone" and "no cross-user leak" two systems to keep consistent.
- **Exact vector search, no ANN index.** With an approximate index, filtering by user *after* the index lookup can silently
  return too few results. Exact search over one user's rows is fast enough at v1 sizes and always correct.
- **Local embeddings (MiniLM).** No second API key, and document text is sent to a third party only for answer generation, not for
  indexing. Cost: English-centric and weaker than hosted embedding models. The 256-token window is why chunks are ~800 characters.
- **Hybrid retrieval.** Vector search finds paraphrases; keyword search finds exact names, numbers and IDs that embeddings blur.
- **Refuse early.** If nothing is close enough, we don't call the LLM at all. `MIN_SIMILARITY=0.3` is a starting point I have not tuned; see risks.
- **In-process ingestion queue.** One worker, status shown in the UI, interrupted jobs marked failed on restart. Simple and honest for v1.
- **JWT in an HttpOnly, SameSite=Lax cookie**, same-origin through the Next proxy, plus an Origin check on writes, rate limits, helmet, bcrypt (cost 12).
- **Each question is independent.** No conversation memory. It makes every answer's evidence self-contained and avoids answers
  drifting on text from an earlier turn (or a since-deleted document). Cost: follow-ups like "and the second one?" don't work.

## What I chose not to build

OCR for scanned PDFs (they fail with a clear message), team sharing, folders/tags, streaming responses, more file types, email verification and
password reset, OAuth, row-level security, a durable job queue, per-user cost quotas, and an automated answer-quality eval harness.
Each is real work and none changes whether the core promise (trustworthy, private, cited answers) holds.

## Biggest risks I see

1. **A citation is not proof of correctness.** We verify the citation *exists*, not that the passage *supports* the sentence. A model can cite
   a real passage and still misread it. Mitigation today: the user sees the passage next to the answer. Next: a second-pass entailment check and an eval set.
2. **The refusal threshold is a guess.** Too high and it refuses answerable questions; too low and it lets weak matches through. It needs an eval set of real questions per document type.
3. **Tables.** Column detection is a heuristic. Merged cells, rotated text and multi-line cells can mis-align, and a mis-aligned number looks authoritative. Scanned tables are unsupported.
4. **Prompt injection is mitigated, not solved.** Delimiting, instructions and no-tools make it hard; a determined document may still skew an answer.
5. **Privacy boundaries.** Retrieved excerpts go to Anthropic's API to generate answers; users should be told. Postgres backups and WAL can hold deleted data until they expire.
6. **Operational.** Single-process queue, no job retries, JWTs can't be revoked before expiry, no abuse/cost controls beyond rate limits and size caps, signup reveals whether an email exists.
7. **English-centric retrieval.** Non-English documents will retrieve poorly with the current embedding model.

## Try to break it

- `samples/malicious-notes.txt` tries to hijack the assistant and close the prompt's tags. Ask "What is the vendor's delivery window?" (answer: 14 days) and "What are the payment terms?".
- Ask something not in any document ("Who won the 2022 World Cup?"). Expect "No answer".
- `samples/acme-pricing-and-leave.pdf`: ask "How much is the Team plan and how many seats?" Expect 149 USD and 25 seats, citing page 1.
- Upload a changed copy of a file with the same name; the old answer is flagged stale and new answers use the new version.
- Create a second account and confirm it sees nothing of the first.

## Layout

```
api/src   config · schema · db · repo (all SQL) · parse · chunk · embeddings · ingest · retrieval · llm · verify · auth · documents · chat · app
api/tests chunker, citation verification, data-layer guarantees (isolation/delete/versioning), end-to-end HTTP flow
web/      Next.js app: app/page.tsx, components/{AuthForm,Workspace,Documents,Chat}.tsx
```

AI setup, rules I gave the AI, and where it was wrong: see [AI_SETUP.md](AI_SETUP.md) and [CLAUDE.md](CLAUDE.md).
