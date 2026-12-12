import path from "node:path";
import mammoth from "mammoth";
import { UserFacingError } from "./errors.js";

export interface Page {
  /** 1-based page number, or null for formats without pages (txt, md, docx). */
  page: number | null;
  text: string;
}

export const ALLOWED_EXTENSIONS = [".pdf", ".txt", ".md", ".docx"];

export async function parseFile(filename: string, buf: Buffer, maxPages: number): Promise<Page[]> {
  const ext = path.extname(filename).toLowerCase();
  let pages: Page[];
  if (ext === ".pdf") {
    if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new UserFacingError("This file is not a valid PDF.");
    pages = await parsePdf(buf, maxPages);
  } else if (ext === ".docx") {
    if (buf.subarray(0, 2).toString("latin1") !== "PK") throw new UserFacingError("This file is not a valid .docx.");
    const { value } = await mammoth.extractRawText({ buffer: buf });
    pages = [{ page: null, text: value }];
  } else if (ext === ".txt" || ext === ".md") {
    if (buf.includes(0)) throw new UserFacingError("This file looks binary, not text.");
    pages = [{ page: null, text: buf.toString("utf8") }];
  } else {
    throw new UserFacingError(`Unsupported file type. Use ${ALLOWED_EXTENSIONS.join(", ")}.`);
  }
  pages = pages.map((p) => ({ ...p, text: p.text.replace(/\u0000/g, "").trim() })).filter((p) => p.text.length > 0);
  if (pages.length === 0) {
    throw new UserFacingError(
      "No text could be extracted. Scanned or image-only documents are not supported (no OCR).",
    );
  }
  return pages;
}

interface TextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Layout-aware PDF extraction. pdf.js gives positioned text fragments; we rebuild lines by y-position and
 * mark wide horizontal gaps as column separators, so a table row comes out as "| Plan | Seats | Price |"
 * instead of the cells being glued together or scattered. Heuristic: works well for ruled and simple tables,
 * not for merged cells or rotated text.
 */
async function parsePdf(buf: Buffer, maxPages: number): Promise<Page[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, verbosity: 0 });
  try {
    return await readPdfPages(task, maxPages);
  } finally {
    await task.destroy().catch(() => {});
  }
}

async function readPdfPages(
  task: Awaited<ReturnType<(typeof import("pdfjs-dist/legacy/build/pdf.mjs"))["getDocument"]>>,
  maxPages: number,
): Promise<Page[]> {
  let doc;
  try {
    doc = await task.promise;
  } catch {
    throw new UserFacingError("This PDF could not be read. It may be corrupted or password-protected.");
  }
  if (doc.numPages > maxPages) {
    throw new UserFacingError(`This PDF has ${doc.numPages} pages; the limit is ${maxPages}.`);
  }
  const pages: Page[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of content.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      const [, , , d, e, f] = it.transform as number[];
      items.push({ str: it.str, x: e!, y: f!, w: it.width, h: Math.abs(it.height || d || 10) });
    }
    pages.push({ page: p, text: layoutToText(items) });
    page.cleanup();
  }
  return pages;
}

interface Seg {
  text: string;
  x0: number;
  x1: number;
}
interface Line {
  y: number;
  h: number;
  segs: Seg[];
}

/** Groups fragments into lines, and each line into segments separated by a visibly wide horizontal gap. */
function buildLines(items: TextItem[]): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextItem[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0]!.y - it.y) <= Math.max(2, it.h * 0.5)) row.push(it);
    else rows.push([it]);
  }
  const lines: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const h = Math.max(...row.map((i) => i.h));
    const segs: Seg[] = [];
    let prevEnd: number | null = null;
    for (const it of row) {
      const t = it.str.trim();
      const gap = prevEnd === null ? 0 : it.x - prevEnd;
      const last = segs[segs.length - 1];
      if (!last || gap > h * 0.9) segs.push({ text: t, x0: it.x, x1: it.x + it.w });
      else {
        last.text += (gap > h * 0.12 ? " " : "") + t;
        last.x1 = it.x + it.w;
      }
      prevEnd = it.x + it.w;
    }
    lines.push({ y: row[0]!.y, h, segs });
  }
  return lines;
}

/** True if enough rows in the run share a column edge (left-aligned or right-aligned) at the same x. */
function isAligned(run: Line[]): boolean {
  const need = Math.max(2, Math.ceil(run.length * 0.6));
  for (const edge of ["x0", "x1"] as const) {
    const buckets = new Map<number, number>();
    for (const line of run) {
      const seen = new Set<number>();
      for (const seg of line.segs.slice(edge === "x0" ? 1 : 0)) seen.add(Math.round(seg[edge] / 4));
      for (const b of seen) buckets.set(b, (buckets.get(b) ?? 0) + 1);
    }
    if ([...buckets.values()].some((n) => n >= need)) return true;
  }
  return false;
}

export function layoutToText(items: TextItem[]): string {
  if (!items.length) return "";
  const lines = buildLines(items);
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (i > 0) {
      const prev = lines[i - 1]!;
      if (prev.y - line.y > Math.max(prev.h, line.h) * 1.9) out.push("");
    }
    if (line.segs.length >= 2) {
      // Collect a run of consecutive multi-segment lines and decide whether it is a table.
      let j = i;
      while (
        j + 1 < lines.length &&
        lines[j + 1]!.segs.length >= 2 &&
        lines[j]!.y - lines[j + 1]!.y <= Math.max(lines[j]!.h, lines[j + 1]!.h) * 1.9
      ) {
        j++;
      }
      const run = lines.slice(i, j + 1);
      if (run.length >= 2 && isAligned(run)) {
        for (const r of run) out.push(`| ${r.segs.map((s) => s.text).join(" | ")} |`);
        i = j + 1;
        continue;
      }
    }
    out.push(line.segs.map((s) => s.text).join(" "));
    i++;
  }
  return out.join("\n").replace(/[ \t]+/g, " ").trim();
}
