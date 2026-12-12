import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { config } from "./config.js";
import { askModel } from "./llm.js";
import * as repo from "./repo.js";
import { retrieve } from "./retrieval.js";
import { verifyAnswer } from "./verify.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

const NOT_FOUND = "I couldn't find anything in your documents that answers this.";
const UNVERIFIED = "I couldn't produce an answer I can back up with your documents, so I'm not going to guess.";

chatRouter.get("/history", async (req, res) => {
  res.json(await repo.listTurns(req.userId!));
});

chatRouter.delete("/history", async (req, res) => {
  await repo.clearTurns(req.userId!);
  res.status(204).end();
});

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.userId ?? "anonymous",
});

chatRouter.post("/", limiter, async (req, res) => {
  const userId = req.userId!;
  const { question } = z.object({ question: z.string().trim().min(3).max(1000) }).parse(req.body);

  if ((await repo.countReadyDocuments(userId)) === 0) {
    res.json({ answerable: false, answer: "Upload a document and wait for it to finish processing, then ask away.", citations: [], saved: false });
    return;
  }

  const { hits, topSimilarity } = await retrieve(userId, question);
  let result: { answerable: boolean; answer: string; citations: repo.Citation[] };

  if (hits.length === 0 || topSimilarity < config.MIN_SIMILARITY) {
    // Nothing close enough: refuse without spending an LLM call or inviting a guess.
    result = { answerable: false, answer: NOT_FOUND, citations: [] };
    } else {
    const out = await askModel(question, hits);
    if (!out) {
      console.log("[chat] outcome=unparseable (the model did not return valid JSON; set DEBUG_LLM=true to see it)");
      result = { answerable: false, answer: UNVERIFIED, citations: [] };
    } else if (!out.answerable) {
      console.log("[chat] outcome=model-said-not-answerable");
      result = { answerable: false, answer: out.answer.slice(0, 500) || NOT_FOUND, citations: [] };
    } else {
      const verified = verifyAnswer(out.answer, hits, out.citations);
      if (verified) console.log(`[chat] outcome=ok citations=${verified.citations.length}`);
      else {
        console.log("[chat] outcome=unverified (answer had no valid [n] citations; set DEBUG_LLM=true to see it)");
        if (process.env.DEBUG_LLM) console.error("[chat] rejected answer:", JSON.stringify(out).slice(0, 800));
      }
      result = verified
        ? { answerable: true, answer: verified.answer, citations: verified.citations }
        : { answerable: false, answer: UNVERIFIED, citations: [] };
    }
  }
  const turn = await repo.saveTurn(userId, { question, ...result });
  res.json(turn);
});
