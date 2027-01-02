import express from "express";
import dotenv from "dotenv";
import cookieParser from "cookie-parser";
import cors from "cors";
import compression from "compression";
import helmet from "helmet";
import { fcmEnabled } from "./lib/fcm.js";
import rateLimit from "express-rate-limit";
import path from "path";
import fs from "fs";

import { connectDB } from "./lib/db.js";
import { wipeChatMediaOnce } from "./lib/wipeChatMedia.js";

import authRoutes from "./routes/auth.route.js";
import messageRoutes from "./routes/message.route.js";
import groupRoutes from "./routes/group.route.js";
import pushRoutes from "./routes/push.route.js";
import callRoutes from "./routes/call.route.js";
import statusRoutes from "./routes/status.route.js";
import highlightRoutes from "./routes/highlight.route.js";
import statusCommentRoutes from "./routes/statusComment.route.js";
import activityRoutes from "./routes/activity.route.js";
import reelRoutes from "./routes/reel.route.js";
import postRoutes from "./routes/post.route.js";
import privacyRoutes from "./routes/privacy.route.js";
import scheduledRoutes from "./routes/scheduled.route.js";
import broadcastRoutes from "./routes/broadcast.route.js";
import mediaRoutes from "./routes/media.route.js";
import playlistRoutes from "./routes/playlist.route.js";
import paymentRoutes from "./routes/payment.route.js";
import adminRoutes from "./routes/admin.route.js";
import accessRoutes from "./routes/access.route.js";
import aiRoutes from "./routes/ai.route.js";
import { maskJsonMiddleware } from "./lib/privateMedia.js";
import { startScheduler } from "./lib/scheduler.js";
import { app, server } from "./lib/socket.js";
import { configureWebPush } from "./lib/webPush.js";
import { checkMail } from "./lib/mailer.js";

dotenv.config();

// One stray error in a socket handler must never take the whole server (and every chat/call) down.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
});
configureWebPush();

const PORT = process.env.PORT || 5001;
const __dirname = path.resolve();

const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim());

// Behind a host's proxy (Render/Railway/…) req.ip must be the real client for rate limiting
app.set("trust proxy", 1);
// Standard security headers (nosniff, HSTS, frame protection, referrer policy…).
// CSP is left to the page itself — the app loads fonts/images/CDN media.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: false }));
app.use(compression()); // gzip API responses for faster loads on slow connections
// Posting a reel can carry a video up to ~50 MB (base64 ≈ 67 MB); every other route stays at 18 MB.
const jsonDefault = express.json({ limit: "18mb" }); // fits base64 image/video/document/audio payloads
const jsonReel = express.json({ limit: "72mb" });
app.use((req, res, next) => (req.method === "POST" && req.path === "/api/reels" ? jsonReel : jsonDefault)(req, res, next));
app.use(cookieParser());
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

// Brute-force protection: failed logins / signups are limited per IP, and the
// whole API gets a generous ceiling so one client can't hammer the server.
const json429 = (message) => (req, res) => res.status(429).json({ message });
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: json429("Too many attempts. Try again in a few minutes."),
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: json429("Too many requests. Slow down a little."),
});
app.use("/api", apiLimiter);
const lockLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: json429("Too many PIN attempts. Try again in a few minutes."),
});
app.use("/api/messages/lock", lockLimiter);
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/signup", authLimiter);
app.use("/api/auth/change-password", authLimiter);
// Forgot password: every request counts (not only failures) so nobody can use it to flood an inbox.
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: json429("Too many attempts. Try again in a few minutes."),
});
app.use("/api/auth/forgot-password", resetLimiter);
app.use("/api/auth/owner-recovery", resetLimiter);

app.use("/api/media", mediaRoutes); // private chat files (checks you are in the chat, then redirects)
app.use("/api", maskJsonMiddleware); // from here on, chat file addresses never leave the server as-is
app.use("/api/auth", authRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/playlists", playlistRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/access", accessRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/calls", callRoutes);
app.use("/api/status", statusRoutes);
app.use("/api/highlights", highlightRoutes);
app.use("/api/status-comments", statusCommentRoutes);
app.use("/api/activity", activityRoutes);
app.use("/api/reels", reelRoutes);
app.use("/api/posts", postRoutes);
app.use("/api/privacy", privacyRoutes);
app.use("/api/scheduled", scheduledRoutes);
app.use("/api/broadcasts", broadcastRoutes);

// Tiny wake-up / keep-alive endpoint (no database, no auth).
// Android "App Links": tells the phone that links to this site (shared reels and posts) belong to the Talkies app,
// so tapping one opens the app instead of the browser. The value is the SHA-256 fingerprint of the key that signs the APK.
app.get("/.well-known/assetlinks.json", (req, res) => {
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.sujaytumu.talkies",
        sha256_cert_fingerprints: ["ED:C6:31:63:76:7E:15:57:71:BA:7B:C6:1E:26:16:7E:C5:2A:88:47:3A:CE:42:CF:BB:F5:06:41:85:D8:1B:2E"],
      },
    },
  ]);
});

app.get("/api/health", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send("ok");
});

// Which Razorpay mode is the server in? (no secrets: only "test", "live" or "none")
app.get("/api/health/payments", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = (process.env.RAZORPAY_KEY_ID || "").trim();
  res.json({ mode: !id ? "none" : id.startsWith("rzp_test_") ? "test" : "live", secret: !!(process.env.RAZORPAY_KEY_SECRET || "").trim() });
});

// Is background push set up on the server? (no secrets, just yes/no)
app.get("/api/health/push", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    webPush: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
    androidPush: fcmEnabled(),
    privateTurn: !!(process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL),
  });
});

if (process.env.NODE_ENV === "production") {
  // The app's files are linked relative ("./assets/..."), so a page opened at /settings/ or /chat/12/x would ask for
  // /settings/assets/... and get index.html back ("script failed"). Send those straight to the real file, and send a
  // trailing-slash address to the same address without it.
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const q = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    const asset = req.path.match(/^\/.+?\/(assets\/[^/]+)$/);
    if (asset) { req.url = `/${asset[1]}${q}`; return next(); }
    const root = req.path.match(/^\/.+?\/(manifest\.json|sw\.js|favicon[^/]*|icon[^/]*\.png)$/);
    if (root) { req.url = `/${root[1]}${q}`; return next(); }
    if (req.path.length > 1 && req.path.endsWith("/") && !req.path.startsWith("/api/")) {
      return res.redirect(301, req.path.replace(/\/+$/, "") + q);
    }
    next();
  });
  // Pre-compressed (brotli) copies made at build time: sent to browsers that accept them, otherwise the normal file.
  const distDir = path.join(__dirname, "../frontend/dist");
  const MIME = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8" };
  const brExists = new Map();
  app.use((req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || !String(req.headers["accept-encoding"] || "").includes("br")) return next();
    const m = req.path.match(/^\/(assets\/[\w.-]+(\.js|\.css|\.svg|\.json))$/);
    if (!m) return next();
    const file = path.join(distDir, m[1] + ".br");
    let ok = brExists.get(file);
    if (ok === undefined) {
      ok = fs.existsSync(file);
      brExists.set(file, ok);
    }
    if (!ok) return next();
    res.setHeader("Content-Encoding", "br");
    res.setHeader("Content-Type", MIME[m[2]]);
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.sendFile(file, (err) => err && !res.headersSent && next());
  });
  app.use(
    express.static(path.join(__dirname, "../frontend/dist"), {
      maxAge: "1d",
      index: false,
      setHeaders(res, filePath) {
        const name = path.basename(filePath);
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          // vite output filenames are content-hashed, safe to cache hard
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else if (name === "sw.js" || name === "manifest.json" || name.endsWith(".html")) {
          // Not content-hashed: must always be revalidated, otherwise phones and
          // installed home-screen apps keep running an old build (and an old
          // service worker) for as long as the cache lifetime.
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    })
  );

  app.get("*", (req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(__dirname, "../frontend", "dist", "index.html"));
  });
}

server.listen(PORT, () => {
  console.log("server is running on PORT:" + PORT);
  checkMail();
  connectDB().then(() => {
    startScheduler();
    wipeChatMediaOnce().catch((e) => console.log("wipe error:", e.message)); // one-time, owner-approved clean-up
  });
});
