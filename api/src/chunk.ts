import type { Page } from "./parse.js";

export interface Chunk {
  idx: number;
  page: number | null;
  content: string;
}

/**
 * ~800 characters keeps a chunk inside the embedding model's 256-token window.
 * Chunks never cross a page boundary, so a citation's page number is always exact.
 */
export const MAX_CHUNK_CHARS = 800;

export function chunkPages(pages: Page[], max = MAX_CHUNK_CHARS): Chunk[] {
  const chunks: Chunk[] = [];
  for (const p of pages) {
    const blocks = p.text
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean)
      .flatMap((b) => (b.length > max ? splitBlock(b, max) : [b]));
    let cur = "";
    const flush = () => {
      if (cur.trim()) chunks.push({ idx: chunks.length, page: p.page, content: cur.trim() });
      cur = "";
    };
    for (const b of blocks) {
      if (cur && cur.length + 2 + b.length > max) flush();
      cur = cur ? `${cur}\n\n${b}` : b;
    }
    flush();
  }
  return chunks;
}

const isTableRow = (l: string) => l.startsWith("|") && l.endsWith("|");

/** Splits an oversized block. Table blocks split between rows and repeat the header row in every piece. */
function splitBlock(block: string, max: number): string[] {
  const lines = block.split("\n");
  if (lines.every(isTableRow) && lines.length > 1) {
    const header = lines[0]!;
    const pieces: string[] = [];
    let cur = header;
    for (const row of lines.slice(1)) {
      if (cur.length + 1 + row.length > max && cur !== header) {
        pieces.push(cur);
        cur = header;
      }
      cur += `\n${row}`;
    }
    pieces.push(cur);
    return pieces.flatMap((p) => (p.length > max ? hardSplit(p, max) : [p]));
  }
  // Prose: pack sentences / lines.
  const units = block.split(/(?<=[.!?])\s+|\n/).filter(Boolean);
  const pieces: string[] = [];
  let cur = "";
  for (const u of units) {
    if (cur && cur.length + 1 + u.length > max) {
      pieces.push(cur);
      cur = "";
    }
    cur = cur ? `${cur} ${u}` : u;
  }
  if (cur) pieces.push(cur);
  return pieces.flatMap((p) => (p.length > max ? hardSplit(p, max) : [p]));
}

function hardSplit(s: string, max: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
  return out;
}
