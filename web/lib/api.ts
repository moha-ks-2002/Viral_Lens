export interface Doc {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  error: string | null;
  size_bytes: number;
  page_count: number | null;
  created_at: string;
}
export interface Citation {
  n: number;
  documentId: string;
  documentName: string;
  page: number | null;
  snippet: string;
}
export interface Turn {
  id: string;
  question: string;
  answer: string;
  answerable: boolean;
  citations: Citation[];
  stale: boolean;
  created_at: string;
}
export interface User {
  id: string;
  email: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T = void>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body && !(init.body instanceof FormData)) headers["content-type"] = "application/json";
  const res = await fetch(`/api${path}`, { credentials: "same-origin", ...init, headers: { ...headers, ...init?.headers } });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}
