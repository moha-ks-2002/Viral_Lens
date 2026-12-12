"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type Doc, type User } from "@/lib/api";
import { Chat } from "./Chat";
import { Documents } from "./Documents";

export function Workspace({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [chatKey, setChatKey] = useState(0); // bump to reload chat history after deletes / clears

  const refresh = useCallback(async () => {
    try {
      setDocs(await api<Doc[]>("/documents"));
    } catch {
      /* keep the previous list; the next poll will retry */
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // Poll while anything is still being processed.
  const processing = docs?.some((d) => d.status === "processing") ?? false;
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [processing, refresh]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    onLogout();
  }
  async function clearChat() {
    if (!confirm("Delete your whole chat history? Your documents stay.")) return;
    await api("/chat/history", { method: "DELETE" });
    setChatKey((k) => k + 1);
  }
  async function deleteAccount() {
    if (!confirm("Permanently delete your account, all documents and all chat history? This can’t be undone.")) return;
    await api("/auth/account", { method: "DELETE" });
    onLogout();
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-rule bg-card px-5 py-3">
        <span className="font-serif text-lg font-semibold">ViralLens</span>
        <details className="relative">
          <summary className="cursor-pointer list-none rounded-md px-3 py-1.5 text-sm text-ink-soft hover:bg-paper">{user.email}</summary>
          <div className="absolute right-0 z-10 mt-1 w-56 rounded-md border border-rule bg-card p-1 text-sm shadow-md">
            <button onClick={logout} className="block w-full rounded px-3 py-2 text-left hover:bg-paper">Log out</button>
            <button onClick={clearChat} className="block w-full rounded px-3 py-2 text-left hover:bg-paper">Clear chat history</button>
            <button onClick={deleteAccount} className="block w-full rounded px-3 py-2 text-left text-danger hover:bg-paper">Delete account and data</button>
          </div>
        </details>
      </header>
      <div className="grid min-h-0 flex-1 md:grid-cols-[340px_1fr]">
        <Documents docs={docs} onChanged={() => { void refresh(); setChatKey((k) => k + 1); }} />
        <Chat key={chatKey} docs={docs} />
      </div>
    </div>
  );
}
