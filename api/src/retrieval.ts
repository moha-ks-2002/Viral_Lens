import { embed } from "./embeddings.js";
import * as repo from "./repo.js";
import type { ChunkHit } from "./repo.js";

export const CONTEXT_CHUNKS = 6;

/** OR-query of the question's content words, sanitised to [a-z0-9] so it can never be tsquery syntax. */
export function toTsQuery(question: string): string | null {
  const words = [...new Set(question.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 12);
  return words.length ? words.join(" | ") : null;
}

/** Reciprocal rank fusion of vector and keyword rankings. */
export function fuse(lists: ChunkHit[][], k = 60): ChunkHit[] {
  const score = new Map<string, number>();
  const byId = new Map<string, ChunkHit>();
  for (const list of lists) {
    list.forEach((h, rank) => {
      byId.set(h.id, h);
      score.set(h.id, (score.get(h.id) ?? 0) + 1 / (k + rank + 1));
    });
  }
  return [...byId.values()].sort((a, b) => score.get(b.id)! - score.get(a.id)!);
}

export interface Retrieval {
  hits: ChunkHit[];
  /** Best cosine similarity among the vector results; used to refuse answering when nothing is close. */
  topSimilarity: number;
}

export async function retrieve(userId: string, question: string): Promise<Retrieval> {
  const [qv] = await embed([question]);
  const tsq = toTsQuery(question);
  const [vec, txt] = await Promise.all([
    repo.searchVector(userId, qv!, 20),
    tsq ? repo.searchText(userId, tsq, qv!, 20) : Promise.resolve([] as ChunkHit[]),
  ]);
  return {
    hits: fuse([vec, txt]).slice(0, CONTEXT_CHUNKS),
    topSimilarity: vec[0]?.similarity ?? 0,
  };
}
