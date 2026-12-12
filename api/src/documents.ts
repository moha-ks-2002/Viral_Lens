import crypto from "node:crypto";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { config } from "./config.js";
import { UserFacingError } from "./errors.js";
import { enqueue } from "./ingest.js";
import { ALLOWED_EXTENSIONS } from "./parse.js";
import * as repo from "./repo.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
});

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const publicDoc = ({ content_hash: _h, ...d }: repo.DocRow) => d;

documentsRouter.get("/", async (req, res) => {
  res.json((await repo.listDocuments(req.userId!)).map(publicDoc));
});

documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const userId = req.userId!;
  const file = req.file;
  if (!file) throw new UserFacingError("Choose a file to upload.");
  // multer decodes the multipart filename as latin1; recover the UTF-8 name, strip any path and control chars.
  const name = path
    .basename(Buffer.from(file.originalname, "latin1").toString("utf8"))
    .replace(/[\u0000-\u001f]/g, "")
    .slice(0, 200);
  const ext = path.extname(name).toLowerCase();
  if (!name || !ALLOWED_EXTENSIONS.includes(ext)) {
    throw new UserFacingError(`Unsupported file type. Use ${ALLOWED_EXTENSIONS.join(", ")}.`, 415);
  }
  if (file.size === 0) throw new UserFacingError("This file is empty.");
  if ((await repo.countDocuments(userId)) >= config.MAX_DOCS_PER_USER) {
    throw new UserFacingError(`You can store up to ${config.MAX_DOCS_PER_USER} documents. Delete some first.`, 409);
  }
  const contentHash = crypto.createHash("sha256").update(file.buffer).digest("hex");
  const latest = await repo.findLatestByName(userId, name);
  if (latest && latest.status === "ready" && latest.content_hash === contentHash) {
    throw new UserFacingError(`"${name}" is already uploaded and unchanged.`, 409);
  }
  const doc = await repo.createDocument(userId, { name, contentHash, sizeBytes: file.size });
  enqueue({ userId, docId: doc.id, filename: name, buffer: file.buffer });
  res.status(202).json(publicDoc(doc));
});

documentsRouter.delete("/:id", async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new UserFacingError("Document not found.", 404);
  if (!(await repo.deleteDocument(req.userId!, id.data))) throw new UserFacingError("Document not found.", 404);
  res.status(204).end();
});
