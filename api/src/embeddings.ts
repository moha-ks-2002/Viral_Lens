import { env, pipeline } from "@xenova/transformers";
import { config } from "./config.js";

// Local embeddings: no API key, and document text never leaves the server for embedding.
env.cacheDir = config.MODEL_CACHE_DIR;
const MODEL = "Xenova/all-MiniLM-L6-v2";

let extractor: Promise<any> | null = null;
const getExtractor = () => (extractor ??= pipeline("feature-extraction", MODEL));

export async function embed(texts: string[]): Promise<number[][]> {
  const ex = await getExtractor();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 16) {
    const t = await ex(texts.slice(i, i + 16), { pooling: "mean", normalize: true });
    out.push(...(t.tolist() as number[][]));
  }
  return out;
}

export const warmUpEmbeddings = () => embed(["warm up"]).then(() => undefined);
