import { chunkPages } from "./chunk.js";
import { config } from "./config.js";
import { embed } from "./embeddings.js";
import { UserFacingError } from "./errors.js";
import { parseFile } from "./parse.js";
import * as repo from "./repo.js";

interface Job {
  userId: string;
  docId: string;
  filename: string;
  buffer: Buffer;
}

// A single in-process worker. Simple and enough for v1; see README for the move to a real queue.
const queue: Job[] = [];
let running = false;

export function enqueue(job: Job): void {
  queue.push(job);
  void drain();
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) await run(job);
  } finally {
    running = false;
  }
}

async function run(job: Job): Promise<void> {
  try {
    const pages = await parseFile(job.filename, job.buffer, config.MAX_PAGES);
    const chunks = chunkPages(pages);
    if (chunks.length > config.MAX_CHUNKS_PER_DOC) {
      throw new UserFacingError("This document is too large to index.");
    }
    const vectors = await embed(chunks.map((c) => c.content));
    await repo.completeDocument(
      job.userId,
      job.docId,
      chunks.map((c, i) => ({ ...c, embedding: vectors[i]! })),
      pages[0]!.page === null ? null : pages.length,
    );
  } catch (e) {
    const msg = e instanceof UserFacingError ? e.message : "Processing failed. Try uploading the file again.";
    if (!(e instanceof UserFacingError)) console.error(`ingest failed for ${job.docId}:`, e);
    await repo.failDocument(job.userId, job.docId, msg).catch(() => {});
  }
}
