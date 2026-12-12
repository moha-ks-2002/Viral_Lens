"use client";

import { useEffect, useState } from "react";
import { AuthForm } from "@/components/AuthForm";
import { Workspace } from "@/components/Workspace";
import { api, ApiError, type User } from "@/lib/api";

export default function Home() {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = still checking

  useEffect(() => {
    api<User>("/auth/me")
      .then(setUser)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) setUser(null);
        else setUser(null);
      });
  }, []);

  if (user === undefined) return <main className="grid h-screen place-items-center text-ink-faint">Loading…</main>;
  if (user === null) return <AuthForm onAuthed={setUser} />;
  return <Workspace user={user} onLogout={() => setUser(null)} />;
}
