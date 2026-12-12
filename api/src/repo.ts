/**
 * The ONLY module that touches the database for user data.
 * Every function takes userId as its first argument and puts it in the WHERE clause.
 * Nothing in routes/ or retrieval/ writes SQL.
 */
import { pool, toVector } from "./db.js";

export type DocStatus = "processing" | "ready" | "failed";
export interface DocRow {
  id: string;
  name: string;
  version: number;
  status: DocStatus;
  error: string | null;
  content_hash: string;
  size_bytes: number;
  page_count: number | null;
  created_at: string;
}
export interface ChunkInput {
  idx: number;
  page: number | null;
  content: string;
  embedding: number[];
}
export interface ChunkHit {
  id: string;
  documentId: string;
  documentName: string;
  page: number | null;
  content: string;
  similarity: number;
}
export interface Citation {
  n: number;
  documentId: string;
  documentName: string;
  page: number | null;
  snippet: string;
}
export interface TurnRow {
  id: string;
  question: string;
  answer: string;
  answerable: boolean;
  citations: Citation[];
  stale: boolean;
  created_at: string;
}

const DOC_COLS = "id, name, version, status, error, content_hash, size_bytes, page_count, created_at";

// ---------- users ----------
export async function createUser(email: string, passwordHash: string) {
  const r = await pool.query<{ id: string; email: string }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email",
    [email, passwordHash],
  );
  return r.rows[0]!;
}
export async function getUserByEmail(email: string) {
  const r = await pool.query<{ id: string; email: string; password_hash: string }>(
    "SELECT id, email, password_hash FROM users WHERE email = $1",
    [email],
  );
  return r.rows[0] ?? null;
}
export async function getUserById(userId: string) {
  const r = await pool.query<{ id: string; email: string }>("SELECT id, email FROM users WHERE id = $1", [userId]);
  return r.rows[0] ?? null;
}
/** Deletes the account; documents, chunks and chat turns go with it via ON DELETE CASCADE. */
export async function deleteUser(userId: string): Promise<void> {
  await pool.query("DELETE FROM users WHERE id = $1", [userId]);
}

// ---------- documents ----------
export async function listDocuments(userId: string): Promise<DocRow[]> {
  const r = await pool.query<DocRow>(
    `SELECT ${DOC_COLS} FROM documents WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return r.rows;
}
export async function countDocuments(userId: string): Promise<number> {
  const r = await pool.query<{ n: string }>("SELECT count(*) AS n FROM documents WHERE user_id = $1", [userId]);
  return Number(r.rows[0]!.n);
}
export async function countReadyDocuments(userId: string): Promise<number> {
  const r = await pool.query<{ n: string }>(
    "SELECT count(*) AS n FROM documents WHERE user_id = $1 AND status = 'ready'",
    [userId],
  );
  return Number(r.rows[0]!.n);
}
export async function findLatestByName(userId: string, name: string): Promise<DocRow | null> {
  const r = await pool.query<DocRow>(
    `SELECT ${DOC_COLS} FROM documents WHERE user_id = $1 AND name = $2 ORDER BY version DESC LIMIT 1`,
    [userId, name],
  );
  return r.rows[0] ?? null;
}
export async function createDocument(
  userId: string,
  d: { name: string; contentHash: string; sizeBytes: number },
): Promise<DocRow> {
  const r = await pool.query<DocRow>(
    `INSERT INTO documents (user_id, name, version, content_hash, size_bytes)
     VALUES ($1, $2, (SELECT COALESCE(MAX(version), 0) + 1 FROM documents WHERE user_id = $1 AND name = $2), $3, $4)
     RETURNING ${DOC_COLS}`,
    [userId, d.name, d.contentHash, d.sizeBytes],
  );
  return r.rows[0]!;
}
export async function failDocument(userId: string, docId: string, error: string): Promise<void> {
  await pool.query("UPDATE documents SET status = 'failed', error = $3 WHERE id = $2 AND user_id = $1", [
    userId,
    docId,
    error,
  ]);
}
/** Called once at startup: jobs that were in flight when the process died can never finish. */
export async function failStuckDocuments(): Promise<void> {
  await pool.query(
    "UPDATE documents SET status = 'failed', error = 'Processing was interrupted. Upload the file again.' WHERE status = 'processing'",
  );
}

/**
 * Atomically publishes a new document version: inserts its chunks, marks it ready, and deletes every other
 * document with the same name (cascading their chunks). Until this commits the old version keeps serving
 * answers; after it commits the old version cannot be retrieved. Chat turns that cited an old version are
 * flagged stale instead of silently looking current.
 */
export async function completeDocument(
  userId: string,
  docId: string,
  chunks: ChunkInput[],
  pageCount: number | null,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const doc = await client.query<{ name: string }>(
      "SELECT name FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE",
      [docId, userId],
    );
    if (!doc.rows[0]) throw new Error("Document no longer exists");
    await client.query(
      `INSERT INTO chunks (document_id, user_id, idx, page, content, embedding)
       SELECT $1::uuid, $2::uuid, t.idx, t.page, t.content, t.emb::vector
       FROM unnest($3::int[], $4::int[], $5::text[], $6::text[]) AS t(idx, page, content, emb)`,
      [
        docId,
        userId,
        chunks.map((c) => c.idx),
        chunks.map((c) => c.page),
        chunks.map((c) => c.content),
        chunks.map((c) => toVector(c.embedding)),
      ],
    );
    const old = await client.query<{ id: string }>(
      "SELECT id FROM documents WHERE user_id = $1 AND name = $2 AND id <> $3",
      [userId, doc.rows[0].name, docId],
    );
    const oldIds = old.rows.map((r) => r.id);
    if (oldIds.length) {
      // Answers that quoted an old version are flagged stale, and re-pointed at the new version so that
      // deleting the document later also deletes them (their snippets are text from the same file).
      await client.query(
        `UPDATE chat_turns SET stale = true, cited_document_ids = cited_document_ids || $3::uuid
         WHERE user_id = $1 AND cited_document_ids && $2::uuid[]`,
        [userId, oldIds, docId],
      );
      await client.query("DELETE FROM documents WHERE user_id = $1 AND id = ANY($2::uuid[])", [userId, oldIds]);
    }
    await client.query(
      "UPDATE documents SET status = 'ready', error = NULL, page_count = $3 WHERE id = $2 AND user_id = $1",
      [userId, docId, pageCount],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/** Hard delete: the document, its chunks/embeddings, and every chat turn that quoted it. */
export async function deleteDocument(userId: string, docId: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM chat_turns WHERE user_id = $1 AND $2::uuid = ANY(cited_document_ids)", [
      userId,
      docId,
    ]);
    const r = await client.query("DELETE FROM documents WHERE id = $2 AND user_id = $1", [userId, docId]);
    await client.query("COMMIT");
    return (r.rowCount ?? 0) > 0;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

// ---------- retrieval ----------
type HitRow = {
  id: string;
  document_id: string;
  name: string;
  page: number | null;
  content: string;
  sim: number;
};
const toHit = (r: HitRow): ChunkHit => ({
  id: r.id,
  documentId: r.document_id,
  documentName: r.name,
  page: r.page,
  content: r.content,
  similarity: Number(r.sim),
});

/** Exact (not approximate) nearest-neighbour search inside one user's ready documents. */
export async function searchVector(userId: string, embedding: number[], limit: number): Promise<ChunkHit[]> {
  const r = await pool.query<HitRow>(
    `SELECT c.id, c.document_id, d.name, c.page, c.content, 1 - (c.embedding <=> $2::vector) AS sim
     FROM chunks c JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
     WHERE c.user_id = $1 AND d.status = 'ready'
     ORDER BY c.embedding <=> $2::vector LIMIT $3`,
    [userId, toVector(embedding), limit],
  );
  return r.rows.map(toHit);
}

/** Keyword search (OR of the question's terms) inside one user's ready documents. */
export async function searchText(
  userId: string,
  tsQuery: string,
  embedding: number[],
  limit: number,
): Promise<ChunkHit[]> {
  const r = await pool.query<HitRow>(
    `SELECT c.id, c.document_id, d.name, c.page, c.content, 1 - (c.embedding <=> $3::vector) AS sim
     FROM chunks c JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id,
          to_tsquery('english', $2) q
     WHERE c.user_id = $1 AND d.status = 'ready' AND c.tsv @@ q
     ORDER BY ts_rank(c.tsv, q) DESC LIMIT $4`,
    [userId, tsQuery, toVector(embedding), limit],
  );
  return r.rows.map(toHit);
}

// ---------- chat ----------
export async function saveTurn(
  userId: string,
  t: { question: string; answer: string; answerable: boolean; citations: Citation[] },
): Promise<TurnRow> {
  const docIds = [...new Set(t.citations.map((c) => c.documentId))];
  const r = await pool.query<TurnRow>(
    `INSERT INTO chat_turns (user_id, question, answer, answerable, citations, cited_document_ids)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::uuid[])
     RETURNING id, question, answer, answerable, citations, stale, created_at`,
    [userId, t.question, t.answer, t.answerable, JSON.stringify(t.citations), docIds],
  );
  return r.rows[0]!;
}
export async function listTurns(userId: string, limit = 100): Promise<TurnRow[]> {
  const r = await pool.query<TurnRow>(
    `SELECT id, question, answer, answerable, citations, stale, created_at FROM (
       SELECT * FROM chat_turns WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2
     ) x ORDER BY created_at ASC`,
    [userId, limit],
  );
  return r.rows;
}
export async function clearTurns(userId: string): Promise<void> {
  await pool.query("DELETE FROM chat_turns WHERE user_id = $1", [userId]);
}

