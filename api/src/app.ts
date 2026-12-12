import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import multer from "multer";
import { ZodError } from "zod";
import { authRouter } from "./auth.js";
import { chatRouter } from "./chat.js";
import { config } from "./config.js";
import { documentsRouter } from "./documents.js";
import { UserFacingError } from "./errors.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cookieParser());
  app.use(express.json({ limit: "100kb" }));

  // CSRF defence in depth (cookie is SameSite=Lax too): state-changing requests must come from our own origin.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && origin !== config.WEB_ORIGIN) {
      res.status(403).json({ error: "Cross-origin request blocked." });
      return;
    }
    next();
  });

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/auth", authRouter);
  app.use("/documents", documentsRouter);
  app.use("/chat", chatRouter);

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof UserFacingError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof ZodError) {
      return void res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request." });
    }
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      return void res
        .status(tooBig ? 413 : 400)
        .json({ error: tooBig ? `File is larger than ${config.MAX_UPLOAD_MB} MB.` : "Invalid upload." });
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong on our side." });
  };
  app.use(onError);
  return app;
}
