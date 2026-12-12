import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Stand-ins for the two things that need the network: the embedding model and Claude.
vi.mock("../src/embeddings.js", () => ({
  embed: async (texts: string[]) =>
    texts.map((t) => {
      const v = new Array(384).fill(0);
      for (const w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        let h = 0;
        for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % 384] += 1;
      }
      const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / n);
    }),
  warmUpEmbeddings: async () => {},
}));
vi.mock("../src/llm.js", async (orig) => ({
  ...(await orig<typeof import("../src/llm.js")>()),
  // "Model" that answers from the top excerpt and cites it.
  askModel: async (_q: string, hits: { content: string }[]) => ({
    answerable: true,
    answer: `${hits[0]!.content.split("\n")[0]} [1]`,
    citations: [1],
  }),
}));

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("HTTP API end to end", () => {
  let base = "";
  let server: import("node:http").Server;
  let db: typeof import("../src/db.js");

  const client = () => {
    let cookie = "";
    return async (path: string, init: RequestInit = {}) => {
      const res = await fetch(base + path, { ...init, headers: { ...(init.headers ?? {}), cookie } });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0]!;
      return res;
    };
  };
  const json = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const upload = (name: string, text: string): RequestInit => {
    const fd = new FormData();
    fd.append("file", new Blob([text]), name);
    return { method: "POST", body: fd };
  };
  const email = () => `t${Math.random().toString(36).slice(2)}@test.dev`;
  async function waitReady(c: ReturnType<typeof client>) {
    for (let i = 0; i < 50; i++) {
      const docs = (await (await c("/documents")).json()) as { status: string }[];
      if (docs.length && docs.every((d) => d.status !== "processing")) return docs;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("document never finished processing");
  }

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = "test";
    db = await import("../src/db.js");
    await db.migrate();
    const { createApp } = await import("../src/app.js");
    server = createApp().listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.close();
    await db.pool.end();
  });

  it("rejects unauthenticated access", async () => {
    const c = client();
    for (const p of ["/documents", "/chat/history", "/auth/me"]) expect((await c(p)).status).toBe(401);
  });

  it("full flow: sign up, upload, ask with a citation, refuse off-topic, delete", async () => {
    const c = client();
    const pw = "correct horse battery";
    expect((await c("/auth/signup", json({ email: email(), password: pw }))).status).toBe(201);

    const up = await c("/documents", upload("handbook.txt", "Meals while travelling are reimbursed up to 40 USD per day.\n\nReceipts are required above 25 USD."));
    expect(up.status).toBe(202);
    const docs = await waitReady(c);
    expect(docs[0]).toMatchObject({ name: "handbook.txt", status: "ready", version: 1 });
    expect(docs[0]).not.toHaveProperty("content_hash");

    const ask = await c("/chat", json({ question: "How much are meals reimbursed per day while travelling?" }));
    const turn = (await ask.json()) as any;
    expect(turn.answerable).toBe(true);
    expect(turn.answer).toContain("[1]");
    expect(turn.citations[0]).toMatchObject({ n: 1, documentName: "handbook.txt" });
    expect(turn.citations[0].snippet).toContain("40 USD");

    // Nothing in the documents is close to this: refuse without calling the model.
    const off = (await (await c("/chat", json({ question: "zebra quantum xylophone saxophone" }))).json()) as any;
    expect(off.answerable).toBe(false);
    expect(off.citations).toEqual([]);

    // Identical re-upload is rejected; a changed file becomes version 2 and replaces version 1.
    expect((await c("/documents", upload("handbook.txt", "Meals while travelling are reimbursed up to 40 USD per day.\n\nReceipts are required above 25 USD."))).status).toBe(409);
    expect((await c("/documents", upload("handbook.txt", "Meals while travelling are reimbursed up to 55 USD per day."))).status).toBe(202);
    const v2 = await waitReady(c);
    expect(v2.map((d: any) => [d.name, d.version])).toEqual([["handbook.txt", 2]]);
    const history = (await (await c("/chat/history")).json()) as any[];
    expect(history.find((t) => t.answerable)?.stale).toBe(true);
    const fresh = (await (await c("/chat", json({ question: "How much are meals reimbursed per day while travelling?" }))).json()) as any;
    expect(fresh.citations[0].snippet).toContain("55 USD");
    expect(fresh.citations[0].snippet).not.toContain("40 USD");

    // Delete: gone from the list, from retrieval, and from chat history.
    expect((await c(`/documents/${v2[0]!.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await (await c("/documents")).json()).toEqual([]);
    expect(((await (await c("/chat/history")).json()) as any[]).filter((t) => t.answerable)).toEqual([]);
  });

  it("keeps users apart over HTTP", async () => {
    const a = client();
    const b = client();
    await a("/auth/signup", json({ email: email(), password: "password-one" }));
    await b("/auth/signup", json({ email: email(), password: "password-two" }));
    await a("/documents", upload("secret.txt", "The merger codename is BLUEBIRD and closes in March."));
    const [doc] = (await waitReady(a)) as any[];

    expect(await (await b("/documents")).json()).toEqual([]);
    expect((await b(`/documents/${doc.id}`, { method: "DELETE" })).status).toBe(404);
    const r = (await (await b("/chat", json({ question: "What is the merger codename?" }))).json()) as any;
    expect(r.answerable).toBe(false);
    expect(JSON.stringify(r)).not.toContain("BLUEBIRD");
    expect((await waitReady(a))[0]).toMatchObject({ id: doc.id, status: "ready" });
  });

  it("rejects bad uploads and cross-origin writes", async () => {
    const c = client();
    await c("/auth/signup", json({ email: email(), password: "password-three" }));
    expect((await c("/documents", upload("evil.exe", "MZ"))).status).toBe(415);
    await c("/documents", upload("fake.pdf", "this is not a pdf"));
    const [d] = (await waitReady(c)) as any[];
    expect(d).toMatchObject({ status: "failed" });
    const res = await c("/documents", { method: "POST", headers: { origin: "https://evil.example" }, body: new FormData() });
    expect(res.status).toBe(403);
  });

  it("deleting the account invalidates the session and removes the data", async () => {
    const c = client();
    await c("/auth/signup", json({ email: email(), password: "password-four" }));
    await c("/documents", upload("a.txt", "hello world content"));
    await waitReady(c);
    expect((await c("/auth/account", { method: "DELETE" })).status).toBe(204);
    expect((await c("/documents")).status).toBe(401);
  });
});
