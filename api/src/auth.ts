import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "./config.js";
import { UserFacingError } from "./errors.js";
import * as repo from "./repo.js";

const COOKIE = "token";
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

const creds = z.object({
  email: z.email().max(254).transform((s) => s.toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

// Compared against when the email is unknown so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

function setSession(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, config.JWT_SECRET, { expiresIn: "7d" });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.COOKIE_SECURE,
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) throw new UserFacingError("Please log in.", 401);
  let sub: string;
  try {
    const payload = jwt.verify(token, config.JWT_SECRET) as jwt.JwtPayload;
    sub = String(payload.sub);
  } catch {
    throw new UserFacingError("Your session has expired. Please log in again.", 401);
  }
  if (!(await repo.getUserById(sub))) throw new UserFacingError("Please log in.", 401);
  req.userId = sub;
  next();
}

export const authRouter = Router();
authRouter.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false }));

authRouter.post("/signup", async (req, res) => {
  const { email, password } = creds.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  try {
    const user = await repo.createUser(email, hash);
    setSession(res, user.id);
    res.status(201).json({ id: user.id, email: user.email });
  } catch (e: any) {
    if (e?.code === "23505") throw new UserFacingError("An account with this email already exists.", 409);
    throw e;
  }
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = creds.parse(req.body);
  const user = await repo.getUserByEmail(email);
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new UserFacingError("Incorrect email or password.", 401);
  setSession(res, user.id);
  res.json({ id: user.id, email: user.email });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(COOKIE, { path: "/" });
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await repo.getUserById(req.userId!);
  res.json(user);
});

/** Deletes the account and, by cascade, every document, chunk and chat turn. */
authRouter.delete("/account", requireAuth, async (req, res) => {
  await repo.deleteUser(req.userId!);
  res.clearCookie(COOKIE, { path: "/" });
  res.status(204).end();
});
