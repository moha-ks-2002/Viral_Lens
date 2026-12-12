"use client";

import { useEffect, useRef, useState } from "react";
import { api, type Citation, type Doc, type Turn } from "@/lib/api";

export function Chat({ docs }: { docs: Doc[] | null }) {
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const hasReady = docs?.some((d) => d.status === "ready") ?? false;

  useEffect(() => {
    api<Turn[]>("/chat/history").then(setTurns).catch(() => setTurns([]));
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns, pending]);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 3 || pending) return;
    setQuestion("");
    setError("");
    setPending(q);
    try {
      const turn = await api<Turn & { saved?: boolean }>("/chat", { method: "POST", body: JSON.stringify({ question: q }) });
      // Unsaved replies (e.g. "upload a document first") have no id and aren't part of history.
      setTurns((t) => [...(t ?? []), turn.id ? turn : { ...turn, id: `local-${Date.now()}`, question: q, stale: false, created_at: new Date().toISOString() }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setQuestion(q);
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="flex min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
        <div className="mx-auto max-w-2xl space-y-8">
          {turns?.length === 0 && !pending && (
            <div className="pt-10 text-center">
              <p className="font-serif text-2xl">{hasReady ? "What do you want to know?" : "Start by adding a document."}</p>
              <p className="mt-2 text-ink-soft">
                {hasReady ? "Ask in plain language. Each answer shows the passage it’s based on." : "Once it’s ready, ask it anything. If the answer isn’t in your documents, you’ll be told so."}
              </p>
            </div>
          )}
          {turns?.map((t) => <TurnView key={t.id} turn={t} />)}
          {pending && (
            <div>
              <p className="rounded-md bg-ink px-4 py-2.5 text-white">{pending}</p>
              <p className="mt-3 text-ink-soft" role="status">Searching your documents…</p>
            </div>
          )}
          <div ref={end} />
        </div>
      </div>
      <form onSubmit={ask} className="border-t border-rule bg-card px-5 py-3">
        <div className="mx-auto max-w-2xl">
          {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <label htmlFor="q" className="sr-only">Your question</label>
            <textarea id="q" rows={2} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
              placeholder={hasReady ? "Ask about your documents…" : "Add a document first"} disabled={!hasReady}
              className="min-h-[3rem] flex-1 resize-none rounded-md border border-rule bg-white px-3 py-2 disabled:bg-paper" />
            <button disabled={!hasReady || !!pending || question.trim().length < 3} className="self-end rounded-md bg-ink px-5 py-2.5 font-medium text-white disabled:opacity-50">Ask</button>
          </div>
        </div>
      </form>
    </section>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [flash, setFlash] = useState<number | null>(null);

  function jump(n: number) {
    setOpen((s) => new Set(s).add(n));
    setFlash(n);
    setTimeout(() => document.getElementById(`src-${turn.id}-${n}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 30);
    setTimeout(() => setFlash(null), 1400);
  }

  const parts = turn.answer.split(/(\[\d+\])/g);
  const staleDocs = [...new Set(turn.citations.map((c) => c.documentName))].join(", ");

  return (
    <article>
      <p className="rounded-md bg-ink px-4 py-2.5 text-white">{turn.question}</p>
      {turn.answerable ? (
        <div className="mt-3">
          {turn.stale && (
            <p className="mb-2 rounded bg-caution-bg px-3 py-2 text-sm text-caution" role="note">
              This answer is based on an older version of {staleDocs}. Ask again to get an answer from the current version.
            </p>
          )}
          <p className="whitespace-pre-wrap font-serif text-lg leading-relaxed">
            {parts.map((p, i) => {
              const m = p.match(/^\[(\d+)\]$/);
              if (!m) return <span key={i}>{p}</span>;
              const n = Number(m[1]);
              return (
                <button key={i} onClick={() => jump(n)} aria-label={`Show source ${n}`}
                  className="mx-0.5 inline-grid h-5 min-w-5 -translate-y-0.5 place-items-center rounded-sm bg-ink px-1 font-sans text-xs font-semibold text-white hover:bg-verified">
                  {n}
                </button>
              );
            })}
          </p>
          <ul className="mt-4 space-y-2" aria-label="Sources">
            {turn.citations.map((c) => (
              <Source key={c.n} turnId={turn.id} c={c} open={open.has(c.n)} flash={flash === c.n}
                toggle={() => setOpen((s) => { const x = new Set(s); x.has(c.n) ? x.delete(c.n) : x.add(c.n); return x; })} />
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 rounded-md border border-caution/30 bg-caution-bg px-4 py-3 text-caution" role="note">
          <span className="font-semibold">No answer. </span>{turn.answer}
        </p>
      )}
    </article>
  );
}

function Source({ turnId, c, open, flash, toggle }: { turnId: string; c: Citation; open: boolean; flash: boolean; toggle: () => void }) {
  return (
    <li id={`src-${turnId}-${c.n}`} className={`rounded-md border-l-4 border-mark bg-card px-4 py-2.5 shadow-sm transition-colors ${flash ? "bg-mark/50" : ""}`}>
      <button onClick={toggle} aria-expanded={open} className="flex w-full items-baseline justify-between gap-3 text-left">
        <span className="text-sm font-medium">
          <span className="mr-2 inline-grid h-5 min-w-5 place-items-center rounded-sm bg-ink px-1 text-xs font-semibold text-white">{c.n}</span>
          {c.documentName}{c.page ? `, page ${c.page}` : ""}
        </span>
        <span className="text-xs text-ink-faint">{open ? "Hide passage" : "Show passage"}</span>
      </button>
      {open && <p className="mt-2 whitespace-pre-wrap border-t border-rule pt-2 font-mono text-[13px] leading-relaxed text-ink-soft">{c.snippet}</p>}
    </li>
  );
}
