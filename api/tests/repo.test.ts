import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Needs a Postgres with pgvector: DATABASE_URL=postgres://... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("data layer guarantees", () => {
  let repo: typeof import("../src/repo.js");
  let db: typeof import("../src/db.js");

  const vec = (k: number) => Array.from({ length: 384 }, (_, i) => (i === k ? 1 : 0));
  const uniq = () => `u${Math.random().toString(36).slice(2)}@test.dev`;
  const chunk = (idx: number, content: string, k: number) => ({ idx, page: 1, content, embedding: vec(k) });

  async function ready(userId: string, name: string, content: string, k: number) {
    const d = await repo.createDocument(userId, { name, contentHash: Math.random().toString(), sizeBytes: 10 });
    await repo.completeDocument(userId, d.id, [chunk(0, content, k)], 1);
    return d;
  }

  beforeAll(async () => {
    db = await import("../src/db.js");
    repo = await import("../src/repo.js");
    await db.migrate();
  });
  afterAll(async () => {
    await db.pool.end();
  });

  it("never returns another user's chunks, by vector or by keyword", async () => {
    const a = await repo.createUser(uniq(), "x");
    const b = await repo.createUser(uniq(), "x");
    await ready(a.id, "secret.pdf", "The merger codename is BLUEBIRD", 5);
    expect((await repo.searchVector(a.id, vec(5), 5)).length).toBe(1);
    expect(await repo.searchVector(b.id, vec(5), 5)).toEqual([]);
    expect(await repo.searchText(b.id, "bluebird", vec(5), 5)).toEqual([]);
    expect((await repo.searchText(a.id, "bluebird", vec(5), 5)).length).toBe(1);
  });

  it("cannot delete or complete another user's document", async () => {
    const a = await repo.createUser(uniq(), "x");
    const b = await repo.createUser(uniq(), "x");
    const d = await ready(a.id, "a.pdf", "alpha", 1);
    expect(await repo.deleteDocument(b.id, d.id)).toBe(false);
    expect((await repo.searchVector(a.id, vec(1), 5)).length).toBe(1);
    await expect(repo.completeDocument(b.id, d.id, [chunk(0, "x", 2)], 1)).rejects.toThrow();
  });

  it("hard-deletes: chunks gone, and chat turns that quoted the document gone", async () => {
    const a = await repo.createUser(uniq(), "x");
    const d = await ready(a.id, "policy.pdf", "Refunds within 30 days", 7);
    await repo.saveTurn(a.id, {
      question: "refund window?",
      answer: "30 days [1]",
      answerable: true,
      citations: [{ n: 1, documentId: d.id, documentName: "policy.pdf", page: 1, snippet: "Refunds within 30 days" }],
    });
    await repo.saveTurn(a.id, { question: "unrelated", answer: "none", answerable: false, citations: [] });

    expect(await repo.deleteDocument(a.id, d.id)).toBe(true);

    expect(await repo.searchVector(a.id, vec(7), 5)).toEqual([]);
    const left = await db.pool.query("SELECT count(*)::int AS n FROM chunks WHERE document_id = $1", [d.id]);
    expect(left.rows[0].n).toBe(0);
    const turns = await repo.listTurns(a.id);
    expect(turns.map((t) => t.question)).toEqual(["unrelated"]);
  });

  it("replaces a document version atomically and flags answers from the old version as stale", async () => {
    const a = await repo.createUser(uniq(), "x");
    const v1 = await ready(a.id, "pricing.pdf", "Price is 29 USD", 3);
    await repo.saveTurn(a.id, {
      question: "price?",
      answer: "29 USD [1]",
      answerable: true,
      citations: [{ n: 1, documentId: v1.id, documentName: "pricing.pdf", page: 1, snippet: "Price is 29 USD" }],
    });

    const v2 = await repo.createDocument(a.id, { name: "pricing.pdf", contentHash: "new", sizeBytes: 10 });
    expect(v2.version).toBe(2);
    // While v2 is still processing, v1 keeps answering and v2 is invisible to retrieval.
    expect((await repo.searchVector(a.id, vec(3), 5))[0]?.content).toBe("Price is 29 USD");
    await repo.completeDocument(a.id, v2.id, [chunk(0, "Price is 39 USD", 4)], 1);

    const hits = await repo.searchVector(a.id, vec(3), 5);
    expect(hits.map((h) => h.content)).toEqual(["Price is 39 USD"]);
    expect((await repo.listDocuments(a.id)).map((d) => [d.name, d.version])).toEqual([["pricing.pdf", 2]]);
    expect((await repo.listTurns(a.id))[0]?.stale).toBe(true);

    // Deleting the document also removes the stale answer that quoted the replaced version.
    expect(await repo.deleteDocument(a.id, v2.id)).toBe(true);
    expect(await repo.listTurns(a.id)).toEqual([]);
  });

  it("a failed new version leaves the old one serving answers", async () => {
    const a = await repo.createUser(uniq(), "x");
    await ready(a.id, "doc.pdf", "old text", 9);
    const v2 = await repo.createDocument(a.id, { name: "doc.pdf", contentHash: "h2", sizeBytes: 10 });
    await repo.failDocument(a.id, v2.id, "boom");
    expect((await repo.searchVector(a.id, vec(9), 5))[0]?.content).toBe("old text");
  });

  it("deleting an account removes documents, chunks and chat turns", async () => {
    const a = await repo.createUser(uniq(), "x");
    const d = await ready(a.id, "x.pdf", "content", 11);
    await repo.saveTurn(a.id, { question: "q?", answer: "a", answerable: false, citations: [] });
    await repo.deleteUser(a.id);
    for (const [table, col, val] of [
      ["documents", "user_id", a.id],
      ["chunks", "document_id", d.id],
      ["chat_turns", "user_id", a.id],
    ] as const) {
      const r = await db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [val]);
      expect(r.rows[0].n).toBe(0);
    }
  });
});
