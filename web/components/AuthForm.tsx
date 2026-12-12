"use client";

import { useState } from "react";
import { api, type User } from "@/lib/api";

export function AuthForm({ onAuthed }: { onAuthed: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const user = await api<User>(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email, password }) });
      onAuthed(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-5xl items-center gap-12 px-6 py-12 md:grid-cols-[1.1fr_1fr]">
      <section>
        <h1 className="font-serif text-4xl leading-tight md:text-5xl">Ask your documents. See the page the answer came from.</h1>
        <p className="mt-5 max-w-md font-serif text-lg leading-relaxed text-ink-soft">
          Upload contracts, policies and reports. Every answer links back to the exact passage, and when your
          documents don’t say, you get “I couldn’t find it” instead of a guess.
        </p>
        <p className="mt-6 max-w-md text-sm text-ink-soft">
          <span className="rounded bg-mark px-1.5 py-0.5 text-ink">Only you can see your files.</span> Delete a file and
          the answers that quoted it are deleted too.
        </p>
      </section>

      <form onSubmit={submit} className="rounded-lg border border-rule bg-card p-6 shadow-sm" aria-label={mode === "login" ? "Log in" : "Create account"}>
        <h2 className="text-xl font-semibold">{mode === "login" ? "Log in" : "Create your account"}</h2>
        <label className="mt-5 block text-sm font-medium" htmlFor="email">Email</label>
        <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full rounded-md border border-rule bg-white px-3 py-2" />
        <label className="mt-4 block text-sm font-medium" htmlFor="password">Password</label>
        <input id="password" type="password" required minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-md border border-rule bg-white px-3 py-2" />
        {mode === "signup" && <p className="mt-1 text-xs text-ink-faint">At least 8 characters.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        <button disabled={busy} className="mt-5 w-full rounded-md bg-ink px-4 py-2.5 font-medium text-white disabled:opacity-60">
          {busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
        </button>
        <button type="button" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}
          className="mt-4 w-full text-center text-sm text-ink-soft underline">
          {mode === "login" ? "New here? Create an account" : "Already have an account? Log in"}
        </button>
      </form>
    </main>
  );
}
