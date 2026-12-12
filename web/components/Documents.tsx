"use client";

import { useRef, useState } from "react";
import { api, type Doc } from "@/lib/api";

const fmtSize = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export function Documents({ docs, onChanged }: { docs: Doc[] | null; onChanged: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [drag, setDrag] = useState(false);

  async function upload(files: FileList | File[]) {
    setError("");
    setUploading(true);
    for (const file of Array.from(files)) {
      const fd = new FormData();
      fd.append("file", file);
      try {
        await api("/documents", { method: "POST", body: fd });
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : "upload failed"}`);
      }
    }
    setUploading(false);
    if (input.current) input.current.value = "";
    onChanged();
  }

  async function remove(d: Doc) {
    if (!confirm(`Delete “${d.name}”? The file’s text and every answer that quoted it will be permanently removed.`)) return;
    try {
      await api(`/documents/${d.id}`, { method: "DELETE" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
    onChanged();
  }

  return (
    <aside className="flex min-h-0 flex-col border-b border-rule bg-card md:border-b-0 md:border-r">
      <div className="p-4">
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}
          className={`rounded-md border border-dashed p-4 text-center text-sm ${drag ? "border-ink bg-mark/40" : "border-rule"}`}
        >
          <input ref={input} type="file" multiple accept=".pdf,.docx,.txt,.md" className="sr-only" id="file"
            onChange={(e) => e.target.files && void upload(e.target.files)} />
          <label htmlFor="file" className="inline-block cursor-pointer rounded-md bg-ink px-4 py-2 font-medium text-white focus-within:outline">
            {uploading ? "Uploading…" : "Add documents"}
          </label>
          <p className="mt-2 text-xs text-ink-faint">PDF, Word, text or Markdown, up to 15 MB. Drop files here.</p>
          <p className="mt-1 text-xs text-ink-faint">Upload a file with the same name to replace it with a newer version.</p>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto px-4 pb-4" aria-label="Your documents">
        {docs === null && <li className="text-sm text-ink-faint">Loading…</li>}
        {docs?.length === 0 && <li className="text-sm text-ink-soft">No documents yet. Add one to start asking questions.</li>}
        {docs?.map((d) => (
          <li key={d.id} className="border-t border-rule py-3 first:border-t-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-medium" title={d.name}>{d.name}</p>
                <p className="text-xs text-ink-faint">
                  {fmtSize(d.size_bytes)}
                  {d.page_count ? ` · ${d.page_count} pages` : ""}
                  {d.version > 1 ? ` · version ${d.version}` : ""}
                </p>
              </div>
              <button onClick={() => remove(d)} aria-label={`Delete ${d.name}`} className="shrink-0 rounded px-2 py-1 text-sm text-ink-soft hover:bg-paper hover:text-danger">
                Delete
              </button>
            </div>
            {d.status === "processing" && <p className="mt-1 text-xs text-ink-soft">Reading and indexing… the previous version, if any, still answers until this finishes.</p>}
            {d.status === "ready" && <p className="mt-1 text-xs text-verified">Ready</p>}
            {d.status === "failed" && <p role="alert" className="mt-1 text-xs text-danger">{d.error ?? "Processing failed."}</p>}
          </li>
        ))}
      </ul>
    </aside>
  );
}
