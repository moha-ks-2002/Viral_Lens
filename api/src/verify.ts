import type { ChunkHit, Citation } from "./repo.js";

/**
 * Small models often cite as [Excerpt 2], [Document 2] or [1, 2] instead of [2][1]. Rewrite those into the
 * canonical form before checking. This only changes notation, never which excerpt is being cited.
 */
export function normaliseMarkers(answer: string): string {
  return answer
    .replace(/\[\s*(?:excerpt|document|doc|source|passage)s?\s*#?\s*(\d+)\s*\]/gi, "[$1]")
    .replace(/\[\s*(\d+(?:\s*[,;]\s*\d+)+)\s*\]/g, (_, list: string) =>
      list
        .split(/[,;]/)
        .map((n) => `[${n.trim()}]`)
        .join(""),
    );
}

/**
 * Checks the model's answer against what we actually retrieved, instead of trusting it:
 *  - it must cite at least one excerpt (inline [n] markers, or failing that the "citations" list it returned),
 *  - every cited number must point at an excerpt we really sent,
 * otherwise the answer is rejected. Markers are renumbered by order of first appearance, and the returned
 * citations carry the exact stored excerpt text, so the user sees the source, not the model's paraphrase of it.
 */
export function verifyAnswer(
  rawAnswer: string,
  hits: ChunkHit[],
  modelCitations: number[] = [],
): { answer: string; citations: Citation[] } | null {
  let answer = normaliseMarkers(rawAnswer);
  let markers = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));

  if (markers.length === 0) {
    // The model listed its sources but forgot the inline markers: attach them at the end of the answer.
    const listed = [...new Set(modelCitations)];
    if (listed.length === 0) return null;
    answer = `${answer.trim()} ${listed.map((n) => `[${n}]`).join("")}`;
    markers = listed;
  }
  if (markers.some((n) => !Number.isInteger(n) || n < 1 || n > hits.length)) return null;

  const renumber = new Map<number, number>();
  for (const n of markers) if (!renumber.has(n)) renumber.set(n, renumber.size + 1);

  const citations: Citation[] = [...renumber.entries()].map(([orig, n]) => {
    const h = hits[orig - 1]!;
    return { n, documentId: h.documentId, documentName: h.documentName, page: h.page, snippet: h.content };
  });
  const rewritten = answer.replace(/\[(\d+)\]/g, (_, d: string) => `[${renumber.get(Number(d))}]`);
  return { answer: rewritten, citations };
}