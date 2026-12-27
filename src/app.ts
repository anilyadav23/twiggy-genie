import { commerceRoutes } from "./commerce/routes.js";
import { guestRoutes, hostRoutes } from "./commerce/group.js";
import { mcpEndpoint } from "./mcp/http.js";
import { genieRoutes } from "./genie/routes.js";
import { resolve } from "node:path";
import { CommerceError } from "./commerce/rules.js";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { sharedLimit } from "./rate-store.js";
import { ZodError } from "zod";
import { Prisma, type PrismaClient } from "./generated/prisma/client.js";
import {
  authenticate,
  checkPassword,
  hashPassword,
  newSession,
} from "./auth.js";
import {
  evalProfile,
  login,
  publicProfile,
  signup,
  updateProfile,
} from "./profiles.js";

export function createApp(db: PrismaClient) {
  const app = express();
  app.disable("x-powered-by");
  if (process.env.RENDER === "true" || process.env.VERCEL === "1")
    app.set("trust proxy", 1);
  app.use(helmet());
  if (process.env.VERCEL !== "1") app.use(express.static(resolve("dist/web")));
  app.all("/mcp", ...mcpEndpoint(db));
  app.use(express.json({ limit: "16kb" }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get("/health", async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  app.use(
    "/api/auth",
    rateLimit({
      ...sharedLimit(db, "auth"),
      windowMs: 15 * 60 * 1000,
      limit: 20,
      skipSuccessfulRequests: true,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "Too many attempts. Try again later." },
    }),
  );
  app.post("/api/auth/signup", async (req, res) => {
    const { password, ...profile } = signup.parse(req.body);
    const session = newSession();
    const user = await db.user.create({
      data: {
        ...profile,
        passwordHash: await hashPassword(password),
        sessions: { create: session.record },
        cart: { create: {} },
      },
      select: publicProfile,
    });
    res.status(201).json({ token: session.token, user });
  });

  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = login.parse(req.body);
    const account = await db.user.findUnique({
      where: { email },
      select: { ...publicProfile, passwordHash: true },
    });
    const matches = await checkPassword(
      password,
      account?.passwordHash ?? undefined,
    );
    if (!account || !matches) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }
    const { passwordHash: _, ...user } = account;
    const session = newSession();
    await db.session.create({ data: { userId: user.id, ...session.record } });
    res.json({ token: session.token, user });
  });

  if (process.env.ENABLE_EVAL_TOKENS !== "false") {
    app.post(
      "/api/eval/token",
      rateLimit({
        ...sharedLimit(db, "eval"),
        windowMs: 60000,
        limit: 120,
        legacyHeaders: false,
      }),
      async (req, res) => {
        const profile = evalProfile.parse(req.body);
        const session = newSession(true);
        await db.user.create({
          data: {
            ...profile,
            isEval: true,
            sessions: { create: session.record },
            cart: { create: {} },
          },
          select: { id: true },
        });
        res.json({ token: session.token });
      },
    );
  }

  const privateApi = express.Router();
  app.use("/api/group", guestRoutes(db));
  privateApi.use(async (req, res, next) => {
    const session = await authenticate(db, req.get("authorization"));
    if (!session) {
      res
        .set("WWW-Authenticate", "Bearer")
        .status(401)
        .json({ error: "Valid bearer token required" });
      return;
    }
    res.locals.session = session;
    next();
  });
  privateApi.get("/profile", async (_req, res) => {
    const user = await db.user.findUniqueOrThrow({
      where: { id: res.locals.session.userId },
      select: publicProfile,
    });
    res.json(user);
  });
  privateApi.patch("/profile", async (req, res) => {
    const profile = updateProfile.parse(req.body);
    const user = await db.user.update({
      where: { id: res.locals.session.userId },
      data: { ...profile, profileVersion: { increment: 1 } },
      select: publicProfile,
    });
    res.json(user);
  });
  privateApi.post("/auth/logout", async (_req, res) => {
    await db.session.deleteMany({
      where: { tokenHash: res.locals.session.tokenHash },
    });
    res.sendStatus(204);
  });
  privateApi.use(commerceRoutes(db));
  privateApi.use("/group", hostRoutes(db));
  if (process.env.NODE_ENV === "production")
    privateApi.post(
      "/genie/chat",
      rateLimit({
        ...sharedLimit(db, "chat"),
        windowMs: 60_000,
        limit: 60,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { error: "Too many messages. Try again in a minute." },
      }),
    );
  privateApi.use("/genie", genieRoutes(db));
  app.use("/api", privateApi);
  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found" });
  });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof CommerceError) {
      res.status(error.status).json({
        error: error.message,
        code: error.code,
        details: error.details,
      });
    } else if (error instanceof ZodError) {
      res.status(400).json({
        error: "Invalid request",
        issues: error.issues.map(({ path, message }) => ({ path, message })),
      });
    } else if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      res.status(409).json({ error: "Account already exists" });
    } else if (
      error.type === "entity.parse.failed" ||
      error.type === "entity.too.large"
    ) {
      res.status(error.status).json({ error: "Invalid or oversized JSON" });
    } else {
      console.error("Request failed", error.name, error.code);
      res.status(500).json({ error: "Internal server error" });
    }
  };
  app.use(errors);
  return app;
}
