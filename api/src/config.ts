import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  // Which LLM writes the answers. "anthropic" uses the Anthropic SDK; "openai-compatible" works with any
  // /chat/completions endpoint: Google Gemini (free tier), Groq (free tier), OpenRouter, or a local Ollama.
  LLM_PROVIDER: z.enum(["anthropic", "openai-compatible"]).default("anthropic"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5-5"),
  LLM_BASE_URL: z.string().optional(), // e.g. https://generativelanguage.googleapis.com/v1beta/openai
  LLM_API_KEY: z.string().optional(), // not needed for a local Ollama
  LLM_MODEL: z.string().optional(),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  MODEL_CACHE_DIR: z.string().default("./.model-cache"),
  // Refuse without calling the LLM only if the best chunk is below this cosine similarity AND no keyword matched.
  MIN_SIMILARITY: z.coerce.number().default(0.2),
  MAX_UPLOAD_MB: z.coerce.number().default(15),
  MAX_PAGES: z.coerce.number().default(400),
  MAX_CHUNKS_PER_DOC: z.coerce.number().default(3000),
  MAX_DOCS_PER_USER: z.coerce.number().default(50),
});

export const config = schema.parse(process.env);
