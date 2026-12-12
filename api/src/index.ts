import { createApp } from "./app.js";
import { config } from "./config.js";
import { migrate } from "./db.js";
import { warmUpEmbeddings } from "./embeddings.js";
import { failStuckDocuments } from "./repo.js";

async function main() {
  await migrate();
  await failStuckDocuments();
  createApp().listen(config.PORT, () => console.log(`API listening on :${config.PORT}`));
  // Download/load the embedding model in the background so the first upload isn't slow.
  warmUpEmbeddings().then(
    () => console.log("Embedding model ready"),
    (e) => console.error("Embedding model failed to load:", e),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
