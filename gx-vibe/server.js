async function recordModerationAction({
  adminId,
  targetUserId = null,
  actionType,
  reason = null,
  details = {}
}) {
  try {
    await pool.query(
      `INSERT INTO moderation_audit_logs
       (admin_id, target_user_id, action_type, reason, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        adminId,
        targetUserId,
        actionType,
        reason,
        JSON.stringify(details)
      ]
    );
  } catch (err) {
    console.error("Moderation audit log error:", err);
  }
}
require("dotenv").config();
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true
});
const app = express();
app.set("trust proxy", 1);
const port = process.env.PORT || 3000;
const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) {
  console.error("JWT_SECRET must be at least 32 characters.");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      mediaSrc: ["'self'", "https://res.cloudinary.com", "blob:"]
    }
  }
}));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    ok: true,
    message: "GX Vibe server is running"
  });
});

const allowedTypes = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const maxUploadBytes = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 250)) * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxUploadBytes,
    files: 1
  },
  fileFilter: (_req, file, cb) =>
    cb(null, allowedTypes.has(file.mimetype))
});

function makeToken(user) {
  return jwt.sign({ sub: String(user.id), username: user.username }, secret, { expiresIn: "7d" });
}
function setAuthCookie(res, token) {
  res.cookie("gxv_session", token, {
    httpOnly: true, secure: process.env.COOKIE_SECURE === "true",
    sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000, path: "/"
  });
}
async function auth(req, res, next) {
  try {
    const token = req.cookies.gxv_session;

    if (!token) {
      return res.status(401).json({ error: "Please sign in." });
    }

    const payload = jwt.verify(token, secret);

    const result = await pool.query(
  `SELECT
     id,
     username,
     display_name,
     bio,
     is_admin,
     EXISTS (
       SELECT 1
       FROM account_suspensions s
       WHERE s.user_id = users.id
         AND s.revoked_at IS NULL
         AND (s.expires_at IS NULL OR s.expires_at > NOW())
     ) AS suspended
   FROM users
   WHERE id = $1`,
  [payload.sub]
);

    if (!result.rowCount) {
      return res.status(401).json({
        error: "Session is no longer valid."
      });
    }
if (result.rows[0].suspended && !result.rows[0].is_admin) {
  return res.status(403).json({
    error: "Your account is temporarily suspended."
  });
}

    req.user = result.rows[0];
    next();
  } catch {
    return res.status(401).json({
      error: "Please sign in again."
    });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.is_admin !== true) {
    return res.status(403).json({
      error: "Administrator access required."
    });
  }

  next();
}

app.post("/api/admin/verify", auth, requireAdmin, async (req, res) => {
  try {
    const password = String(req.body.password || "");

    if (!password || password.length > 256) {
      return res.status(400).json({
        error: "Enter your password."
      });
    }

    const result = await pool.query(
      "SELECT password_hash FROM users WHERE id = $1",
      [req.user.id]
    );

    if (
      !result.rowCount ||
      !(await bcrypt.compare(password, result.rows[0].password_hash))
    ) {
      return res.status(401).json({
        error: "Password verification failed."
      });
    }

    const verificationToken = jwt.sign(
      {
        sub: String(req.user.id),
        adminVerified: true
      },
      secret,
      { expiresIn: "5m" }
    );

    res.cookie("gxv_admin_verified", verificationToken, {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === "true",
      sameSite: "lax",
      maxAge: 5 * 60 * 1000,
      path: "/"
    });

    res.json({
      message: "Administrator verification successful.",
      expiresIn: 300
    });
  } catch (e) {
    console.error("Admin verification error:", e);
    res.status(500).json({
      error: "Could not verify administrator."
    });
  }
});

function requireFreshAdmin(req, res, next) {
  try {
    const token = req.cookies.gxv_admin_verified;

    if (!token) {
      return res.status(403).json({
        error: "Administrator re-verification required."
      });
    }

    const payload = jwt.verify(token, secret);

    if (
      payload.adminVerified !== true ||
      String(payload.sub) !== String(req.user.id)
    ) {
      return res.status(403).json({
        error: "Administrator re-verification required."
      });
    }

    next();
  } catch {
    return res.status(403).json({
      error: "Administrator verification expired. Verify again."
    });
  }
}

app.get("/api/admin/audit-logs", auth, requireAdmin, requireFreshAdmin, async (req, res) => {
  try {
    const limit = Math.min(
      Math.max(Number(req.query.limit) || 50, 1),
      100
    );

    const result = await pool.query(
      `SELECT
         l.id,
         l.admin_id,
         l.target_user_id,
         l.action_type,
         l.reason,
         l.details,
         l.created_at,
         a.username AS admin_username,
         t.username AS target_username
       FROM moderation_audit_logs l
       LEFT JOIN users a ON a.id = l.admin_id
       LEFT JOIN users t ON t.id = l.target_user_id
       ORDER BY l.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json({ logs: result.rows });
  } catch (error) {
    console.error("Audit logs error:", error);
    res.status(500).json({
      error: "Unable to load audit logs."
    });
  }
});
app.get("/api/admin/audit-logs", auth, requireAdmin, async (req, res) => {
  try {
    const {
      actionType,
      adminUsername,
      targetUsername,
      fromDate,
      toDate
    } = req.query;

    const conditions = [];
    const values = [];

    if (actionType) {
      values.push(actionType);
      conditions.push(`a.action_type = $${values.length}`);
    }

    if (adminUsername) {
      values.push(`%${adminUsername}%`);
      conditions.push(`admin.username ILIKE $${values.length}`);
    }

    if (targetUsername) {
      values.push(`%${targetUsername}%`);
      conditions.push(`target.username ILIKE $${values.length}`);
    }

    if (fromDate) {
      values.push(fromDate);
      conditions.push(`a.created_at >= $${values.length}::date`);
    }

    if (toDate) {
      values.push(toDate);
      conditions.push(
        `a.created_at < ($${values.length}::date + INTERVAL '1 day')`
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const result = await pool.query(
      `SELECT
          a.id,
          admin.username AS admin_username,
          target.username AS target_username,
          a.action_type,
          a.reason,
          a.details,
          a.created_at
       FROM moderation_audit_logs a
       LEFT JOIN users admin ON admin.id = a.admin_id
       LEFT JOIN users target ON target.id = a.target_user_id
       ${whereClause}
       ORDER BY a.created_at DESC
       LIMIT 50`,
      values
    );

    res.json({ logs: result.rows });
  } catch (e) {
    console.error("Audit log loading error:", e);
    res.status(500).json({
      error: "Could not load moderation audit logs."
    });
  }
});
app.get("/api/admin/audit-logs/export", auth, requireAdmin, async (req, res) => {
  try {
    const {
      actionType,
      adminUsername,
      targetUsername,
      fromDate,
      toDate
    } = req.query;

    const conditions = [];
    const values = [];

    if (actionType) {
      values.push(actionType);
      conditions.push(`a.action_type = $${values.length}`);
    }

    if (adminUsername) {
      values.push(`%${adminUsername}%`);
      conditions.push(`admin.username ILIKE $${values.length}`);
    }

    if (targetUsername) {
      values.push(`%${targetUsername}%`);
      conditions.push(`target.username ILIKE $${values.length}`);
    }

    if (fromDate) {
      values.push(fromDate);
      conditions.push(`a.created_at >= $${values.length}::date`);
    }

    if (toDate) {
      values.push(toDate);
      conditions.push(
        `a.created_at < ($${values.length}::date + INTERVAL '1 day')`
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const result = await pool.query(
      `SELECT
          a.id,
          admin.username AS admin_username,
          target.username AS target_username,
          a.action_type,
          a.reason,
          a.details,
          a.created_at
       FROM moderation_audit_logs a
       LEFT JOIN users admin ON admin.id = a.admin_id
       LEFT JOIN users target ON target.id = a.target_user_id
       ${whereClause}
       ORDER BY a.created_at DESC
       LIMIT 5000`,
      values
    );

    const columns = [
      "ID",
      "Admin",
      "Target",
      "Action",
      "Reason",
      "Details",
      "Date"
    ];

    function csvCell(value) {
      let text = value == null ? "" : String(value);

      // Prevent spreadsheet formula injection.
      if (/^[\s]*[=+\-@]/.test(text)) {
        text = "'" + text;
      }

      return `"${text.replace(/"/g, '""')}"`;
    }

    const rows = result.rows.map(log => [
      log.id,
      log.admin_username || "Unknown",
      log.target_username || "Deleted user",
      log.action_type,
      log.reason || "",
      JSON.stringify(log.details || {}),
      new Date(log.created_at).toISOString()
    ]);

    const csv = [
      columns.map(csvCell).join(","),
      ...rows.map(row => row.map(csvCell).join(","))
    ].join("\r\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="gx-vibe-audit-logs.csv"'
    );

    res.send("\uFEFF" + csv);
  } catch (e) {
    console.error("Audit log export error:", e);
    res.status(500).json({
      error: "Could not export audit logs."
    });
  }
});
app.post("/api/admin/users/:id/suspend", auth, requireAdmin, requireFreshAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const reason = cleanText(req.body.reason, 500);
    const expiresAt = req.body.expiresAt || null;

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: "Invalid user ID." });
    }
if (userId === req.user.id) {
  return res.status(400).json({
    error: "You cannot suspend your own account."
  });
}

    if (!reason) {
      return res.status(400).json({ error: "A suspension reason is required." });
    }

    if (expiresAt && (
  !Number.isFinite(Date.parse(expiresAt)) ||
  Date.parse(expiresAt) <= Date.now()
)) {
  return res.status(400).json({
    error: "Expiry date must be in the future."
  });
}

    const target = await pool.query(
      "SELECT id, is_admin FROM users WHERE id = $1",
      [userId]
    );

    if (!target.rowCount) {
      return res.status(404).json({ error: "User not found." });
    }

    if (target.rows[0].is_admin) {
      return res.status(403).json({
        error: "Administrator accounts cannot be suspended."
      });
    }

    const active = await pool.query(
      `SELECT id FROM account_suspensions
       WHERE user_id = $1
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())
       LIMIT 1`,
      [userId]
    );

    if (active.rowCount) {
      return res.status(409).json({
        error: "This user already has an active suspension."
      });
    }

    const result = await pool.query(
      `INSERT INTO account_suspensions
       (user_id, admin_id, reason, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, reason, suspended_at, expires_at`,
      [userId, req.user.id, reason, expiresAt]
    );

        await recordModerationAction({
      adminId: req.user.id,
      targetUserId: userId,
      actionType: "account_suspended",
      reason: reason,
      details: {
        suspensionId: result.rows[0].id,
        expiresAt: result.rows[0].expires_at
      }
    });

    res.status(201).json({
      message: "Account suspended successfully.",
      suspension: result.rows[0]
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not suspend account." });
  }
});
app.post("/api/admin/users/:id/unsuspend", auth, requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: "Invalid user ID." });
    }

    const result = await pool.query(
      `UPDATE account_suspensions
       SET revoked_at = NOW(),
           revoked_by = $1
       WHERE user_id = $2
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())
       RETURNING id, user_id, reason, suspended_at, expires_at, revoked_at`,
      [req.user.id, userId]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: "No active suspension found for this user."
      });
    }

        await recordModerationAction({
      adminId: req.user.id,
      targetUserId: userId,
      actionType: "suspension_revoked",
      reason: result.rows[0].reason,
      details: {
        suspensionId: result.rows[0].id
      }
    });

    res.json({
      message: "Suspension revoked successfully.",
      suspension: result.rows[0]
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not revoke suspension." });
  }
});
app.get("/api/admin/users/:id/suspensions", auth, requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: "Invalid user ID." });
    }

    const result = await pool.query(
      `SELECT
         s.id,
         s.reason,
         s.suspended_at,
         s.expires_at,
         s.revoked_at,
         admin.username AS issued_by,
         revoker.username AS revoked_by_username
       FROM account_suspensions s
       JOIN users admin ON admin.id = s.admin_id
       LEFT JOIN users revoker ON revoker.id = s.revoked_by
       WHERE s.user_id = $1
       ORDER BY s.suspended_at DESC
       LIMIT 100`,
      [userId]
    );

    res.json({ suspensions: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not load suspension history." });
  }
});
    
async function optionalAuth(req, res, next) {
  try {
    const token = req.cookies.gxv_session;

    if (!token) {
      req.user = null;
      return next();
    }

    const payload = jwt.verify(token, secret);

    const result = await pool.query(
      "SELECT id, username, display_name FROM users WHERE id=$1",
      [payload.sub]
    );

    req.user = result.rowCount ? result.rows[0] : null;
    next();
  } catch {
    req.user = null;
    next();
  }
}
function cleanText(value, max) {
  return String(value || "").trim().slice(0, max);
}
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many login attempts. Please try again later."
  }
});

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many registration attempts. Please try again later."
  }
});
app.get("/api/health", async (_req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true, service: "GX Vibe" }); }
  catch { res.status(503).json({ ok: false, error: "Database unavailable" }); }
});
app.post("/api/auth/register", registerLimiter, async (req, res) => {
  try {
    const username = cleanText(req.body.username, 24).toLowerCase();
    const email = cleanText(req.body.email, 255).toLowerCase();
    const displayName = cleanText(req.body.displayName || username, 60);
    const password = String(req.body.password || "");
    if (!/^[a-z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: "Username must be 3–24 letters, numbers or underscores." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
    if (password.length < 10) return res.status(400).json({ error: "Use a password with at least 10 characters." });
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      "INSERT INTO users(username,email,password_hash,display_name) VALUES($1,$2,$3,$4) RETURNING id,username,display_name,bio",
      [username, email, hash, displayName]
    );
    setAuthCookie(res, makeToken(result.rows[0]));
    res.status(201).json({ user: result.rows[0] });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "That username or email is already registered." });
    console.error(e); res.status(500).json({ error: "Could not create account." });
  }
});

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  try {
    const login = cleanText(req.body.login, 255).toLowerCase();
    const result = await pool.query(
      "SELECT id,username,display_name,bio,password_hash,is_admin FROM users WHERE username=$1 OR email=$1", [login]
    );
    if (!result.rowCount || !(await bcrypt.compare(String(req.body.password || ""), result.rows[0].password_hash))) {
      return res.status(401).json({ error: "Incorrect username/email or password." });
    }
    const user = result.rows[0];

const suspensionCheck = await pool.query(
  `SELECT EXISTS (
     SELECT 1
     FROM account_suspensions
     WHERE user_id = $1
       AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > NOW())
   ) AS suspended`,
  [user.id]
);

if (suspensionCheck.rows[0].suspended && !user.is_admin) {
  return res.status(403).json({
    error: "Your account is temporarily suspended."
  });
}

setAuthCookie(res, makeToken(user));
    delete user.password_hash;
    res.json({ user });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not sign in." }); }
});

app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie("gxv_session", { httpOnly: true, secure: process.env.COOKIE_SECURE === "true", sameSite: "lax", path: "/" });
  res.json({ ok: true });
});
app.get("/api/me", auth, (req, res) => res.json({ user: req.user }));

app.get("/api/videos", optionalAuth, async (req, res) => {
  try {
    const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 20));

    const result = await pool.query(
      `SELECT
          v.id,
          v.title,
          v.description,
          v.storage_url,
          v.mime_type,
          v.size_bytes,
          v.created_at,
          u.username,
          u.display_name,
          (SELECT COUNT(*)
           FROM video_likes vl
           WHERE vl.video_id = v.id) AS like_count,
          EXISTS (
            SELECT 1
            FROM video_likes vl
            WHERE vl.video_id = v.id
              AND vl.user_id = $2
          ) AS liked
       FROM videos v
       JOIN users u ON u.id = v.user_id
       ORDER BY v.created_at DESC
       LIMIT $1`,
      [limit, req.user?.id || null]
    );

    res.json({ videos: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not load videos." });
  }
});
app.get("/api/videos/:id/comments", optionalAuth, async (req, res) => {
  try {
    const videoId = Number(req.params.id);

    if (!Number.isSafeInteger(videoId) || videoId < 1) {
      return res.status(400).json({ error: "Invalid video." });
    }

    const result = await pool.query(
      `SELECT
          c.id,
          c.user_id,
          c.content,
          c.created_at,
          u.username,
          u.display_name,
          (c.user_id = $2) AS is_mine
       FROM comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.video_id = $1
       ORDER BY c.created_at ASC
       LIMIT 100`,
      [videoId, req.user?.id || null]
    );

    res.json({ comments: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not load comments." });
  }
});

app.post("/api/videos/:id/comments", auth, async (req, res) => {
  try {
    const videoId = Number(req.params.id);
    const content = cleanText(req.body.content, 1000);

    if (!Number.isSafeInteger(videoId) || videoId < 1) {
      return res.status(400).json({ error: "Invalid video." });
    }

    if (!content) {
      return res.status(400).json({ error: "Comment cannot be empty." });
    }

    const video = await pool.query(
      "SELECT id FROM videos WHERE id=$1",
      [videoId]
    );

    if (!video.rowCount) {
      return res.status(404).json({ error: "Video not found." });
    }

    const result = await pool.query(
      `INSERT INTO comments (user_id, video_id, content)
       VALUES ($1, $2, $3)
       RETURNING id, content, created_at`,
      [req.user.id, videoId, content]
    );

    res.status(201).json({ comment: result.rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not post comment." });
  }
});
app.delete("/api/comments/:commentId", auth, async (req, res) => {
  try {
    const commentId = Number(req.params.commentId);

    if (!Number.isSafeInteger(commentId) || commentId < 1) {
      return res.status(400).json({ error: "Invalid comment." });
    }

    const result = await pool.query(
      `DELETE FROM comments
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [commentId, req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: "Comment not found or you cannot delete it."
      });
    }

    res.json({ deleted: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not delete comment." });
  }
});
app.post("/api/comments/:commentId/report", auth, async (req, res) => {
  try {
    const commentId = Number(req.params.commentId);

    if (!Number.isSafeInteger(commentId) || commentId < 1) {
      return res.status(400).json({ error: "Invalid comment." });
    }

    const reason = cleanText(req.body.reason, 100);

    const allowedReasons = [
      "Spam",
      "Harassment or bullying",
      "Inappropriate content",
      "Other"
    ];

    if (!allowedReasons.includes(reason)) {
      return res.status(400).json({ error: "Invalid report reason." });
    }

    const comment = await pool.query(
      "SELECT id FROM comments WHERE id=$1",
      [commentId]
    );

    if (!comment.rowCount) {
      return res.status(404).json({ error: "Comment not found." });
    }

    const result = await pool.query(
      `INSERT INTO comment_reports (comment_id, reporter_id, reason)
       VALUES ($1, $2, $3)
       ON CONFLICT (comment_id, reporter_id) DO NOTHING
       RETURNING id`,
      [commentId, req.user.id, reason]
    );

    if (!result.rowCount) {
      return res.status(409).json({
        error: "You have already reported this comment."
      });
    }

    res.status(201).json({ reported: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not report comment." });
  }
});
app.get("/api/admin/users/search", auth, requireAdmin, async (req, res) => {
  try {
    const search = String(req.query.q || "").trim();

    if (search.length < 2) {
      return res.status(400).json({
        error: "Enter at least 2 characters."
      });
    }

    if (search.length > 50) {
      return res.status(400).json({
        error: "Search is too long."
      });
    }

    const result = await pool.query(
      `SELECT id, username, display_name
       FROM users
       WHERE username ILIKE $1
          OR display_name ILIKE $1
       ORDER BY username
       LIMIT 20`,
      [`%${search}%`]
    );

    res.json({ users: result.rows });
  } catch (e) {
    console.error("Admin user search error:", e);
    res.status(500).json({
      error: "Could not search users."
    });
  }
});
app.get("/api/admin/users/:id/moderation", auth, requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id);

    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(400).json({ error: "Invalid user ID." });
    }

    const userResult = await pool.query(
      `SELECT id, username, display_name
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: "User not found." });
    }

    const warningsResult = await pool.query(
      `SELECT
         w.id,
         w.reason,
         w.created_at,
         admin.username AS admin_username
       FROM user_warnings w
       JOIN users admin ON admin.id = w.admin_id
       WHERE w.user_id = $1
       ORDER BY w.created_at DESC`,
      [userId]
    );

    const reportsResult = await pool.query(
      `SELECT
         cr.id AS report_id,
         cr.reason,
         cr.status,
         cr.created_at,
         cr.reviewed_at,
         c.content AS comment_content
       FROM comment_reports cr
       LEFT JOIN comments c ON c.id = cr.comment_id
       WHERE c.user_id = $1
          OR cr.comment_id IN (
            SELECT id FROM comments WHERE user_id = $1
          )
       ORDER BY cr.created_at DESC
       LIMIT 100`,
      [userId]
    );

    res.json({
      user: userResult.rows[0],
      warnings: warningsResult.rows,
      reports: reportsResult.rows
    });
  } catch (e) {
    console.error("Moderation profile error:", e);
    res.status(500).json({
      error: "Could not load moderation profile."
    });
  }
});
app.get("/api/admin/user-warnings", auth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         w.id,
         w.user_id,
         w.admin_id,
         w.reason,
         w.created_at,
         warned.username AS warned_username,
         admin.username AS admin_username
       FROM user_warnings w
       JOIN users warned ON warned.id = w.user_id
       JOIN users admin ON admin.id = w.admin_id
       ORDER BY w.created_at DESC
       LIMIT 100`
    );

    res.json({ warnings: result.rows });
  } catch (e) {
    console.error("Warning history error:", e);
    res.status(500).json({
      error: "Could not load warning history."
    });
  }
});
app.post("/api/admin/users/:id/warn", auth, requireAdmin, async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const reason = String(req.body.reason || "").trim();

    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(400).json({ error: "Invalid user ID." });
    }
if (userId === req.user.id) {
  return res.status(400).json({
    error: "You cannot issue a warning to your own account."
  });
}

    if (!reason || reason.length > 500) {
      return res.status(400).json({
        error: "Warning reason is required (maximum 500 characters)."
      });
    }

    const user = await pool.query(
      "SELECT id FROM users WHERE id = $1",
      [userId]
    );

    if (user.rows.length === 0) {
      return res.status(404).json({ error: "User not found." });
    }

    const result = await pool.query(
      `INSERT INTO user_warnings (user_id, admin_id, reason)
       VALUES ($1, $2, $3)
       RETURNING id, user_id, admin_id, reason, created_at`,
      [userId, req.user.id, reason]
    );

        await recordModerationAction({
      adminId: req.user.id,
      targetUserId: userId,
      actionType: "user_warning_issued",
      reason: reason,
      details: {
        warningId: result.rows[0].id
      }
    });

    res.status(201).json({
      message: "Warning issued successfully.",
      warning: result.rows[0]
    });
  } catch (e) {
    console.error("Issue warning error:", e);
    res.status(500).json({ error: "Could not issue warning." });
  }
});
app.get("/api/admin/comment-reports", auth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
          cr.id AS report_id,
          cr.reason,
          cr.status,
          cr.created_at AS report_created_at,
          cr.reviewed_at,
          c.id AS comment_id,
          c.content AS comment_content,
          c.created_at AS comment_created_at,
          comment_user.username AS comment_author,
          reporter.username AS reporter_username
       FROM comment_reports cr
       LEFT JOIN comments c ON c.id = cr.comment_id
       LEFT JOIN users comment_user ON comment_user.id = c.user_id
       JOIN users reporter ON reporter.id = cr.reporter_id
       ORDER BY cr.created_at DESC
       LIMIT 100`
    );

    res.json({ reports: result.rows });
  } catch (e) {
    console.error("Admin reports error:", e);
    res.status(500).json({
      error: "Could not load moderation reports."
    });
  }
});
app.post("/api/admin/comment-reports/:id/dismiss", auth, requireAdmin, async (req, res) => {
  try {
    const reportId = Number(req.params.id);

    if (!Number.isInteger(reportId) || reportId <= 0) {
      return res.status(400).json({ error: "Invalid report ID." });
    }

    const result = await pool.query(
      `UPDATE comment_reports
       SET status = 'dismissed',
           reviewed_at = NOW()
       WHERE id = $1
         AND status = 'pending'
       RETURNING id, status, reviewed_at`,
      [reportId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Pending report not found."
      });
    }

       await recordModerationAction({
      adminId: req.user.id,
      actionType: "comment_report_dismissed",
      reason: "Report dismissed",
      details: {
        reportId: result.rows[0].id,
        reportStatus: result.rows[0].status
      }
    });

    res.json({
      message: "Report dismissed successfully.",
      report: result.rows[0]
    });
  } catch (e) {
    console.error("Dismiss report error:", e);
    res.status(500).json({
      error: "Could not dismiss report."
    });
  }
});
app.post("/api/admin/comment-reports/:id/remove-comment", auth, requireAdmin, async (req, res) => {
  const client = await pool.connect();

  try {
    const reportId = Number(req.params.id);

    if (!Number.isInteger(reportId) || reportId <= 0) {
      return res.status(400).json({ error: "Invalid report ID." });
    }

    await client.query("BEGIN");

    const report = await client.query(
      `SELECT comment_id
       FROM comment_reports
       WHERE id = $1
         AND status = 'pending'
       FOR UPDATE`,
      [reportId]
    );

    if (report.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        error: "Pending report not found."
      });
    }

    const commentId = report.rows[0].comment_id;

    await client.query(
      `UPDATE comment_reports
       SET status = 'removed',
           reviewed_at = NOW()
       WHERE id = $1`,
      [reportId]
    );

    if (commentId !== null) {
      await client.query(
        `DELETE FROM comments
         WHERE id = $1`,
        [commentId]
      );
    }

    await client.query("COMMIT");
await recordModerationAction({
  adminId: req.user.id,
  actionType: "comment_report_removed",
  reason: "Reported comment removed",
  details: {
    reportId: reportId,
    commentId: commentId
  }
});

    res.json({
      message: "Reported comment removed and report history retained."
    });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("Remove reported comment error:", e);
    res.status(500).json({
      error: "Could not remove reported comment."
    });
  } finally {
    client.release();
  }
});

app.post("/api/videos/:id/like",
  auth,
  async (req, res) => {
    try {
      const videoId = Number(req.params.id);

      if (!Number.isSafeInteger(videoId) || videoId < 1) {
        return res.status(400).json({ error: "Invalid video." });
      }

      const result = await pool.query(
        `INSERT INTO video_likes (user_id, video_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, video_id) DO NOTHING
         RETURNING id`,
        [req.user.id, videoId]
      );

      let liked;

      if (result.rowCount > 0) {
        liked = true;
      } else {
        await pool.query(
          `DELETE FROM video_likes
           WHERE user_id = $1 AND video_id = $2`,
          [req.user.id, videoId]
        );

        liked = false;
      }

      const countResult = await pool.query(
        `SELECT COUNT(*)::int AS like_count
         FROM video_likes
         WHERE video_id = $1`,
        [videoId]
      );

      res.json({
        liked,
        like_count: countResult.rows[0].like_count
      });
    } catch (e) {
      console.error("Like update error:", e);
      res.status(500).json({ error: "Could not update like." });
    }
  }
);

app.post("/api/videos", auth, (req, res, next) => {
  upload.single("video")(req, res, (err) => {
console.log("LIKE ROUTE REACHED", req.params.id, req.user?.id);
    if (err) {
      return res.status(400).json({
        error: err.code === "LIMIT_FILE_SIZE"
          ? "Video exceeds the configured upload size."
          : "Upload failed. Use MP4, WebM or MOV."
      });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({
      error: "Choose a supported video file."
    });
  }

  try {
    const title = cleanText(req.body.title, 120);
    const description = cleanText(req.body.description, 500);

    if (!title) {
      return res.status(400).json({
        error: "Add a video title."
      });
    }

    const cloudResult = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          resource_type: "video",
          folder: "gx-vibe/videos"
        },
        (error, result) => {
          if (error) reject(error);
          else resolve(result);
        }
      );

      stream.end(req.file.buffer);
    });

    const url = cloudResult.secure_url;

    const result = await pool.query(
      `INSERT INTO videos
      (user_id,title,description,storage_url,
       original_filename,mime_type,size_bytes)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      RETURNING id,title,description,storage_url,
      mime_type,size_bytes,created_at`,
      [
        req.user.id,
        title,
        description,
        url,
        req.file.originalname,
        req.file.mimetype,
        req.file.size
      ]
    );

    res.status(201).json({ video: result.rows[0] });

  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: "Could not upload or save video."
    });
  }
});

app.post("/api/videos/:id/report", auth, async (req, res) => {
  try {
    const videoId = Number(req.params.id);
    if (!Number.isSafeInteger(videoId) || videoId < 1) return res.status(400).json({ error: "Invalid video." });
    const reason = cleanText(req.body.reason, 80);
    if (!["spam","harassment","unsafe","copyright","other"].includes(reason)) return res.status(400).json({ error: "Choose a report reason." });
    await pool.query(
      "INSERT INTO reports(reporter_id,video_id,reason,details) VALUES($1,$2,$3,$4)",
      [req.user.id, videoId, reason, cleanText(req.body.details, 500)]
    );
    res.status(201).json({ ok: true, message: "Report received for review." });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not submit report." }); }
});

app.get("/api/ai/status", (_req, res) => {
  res.json({ available: false, message: "AI services are not connected yet. The Creative Studio interface is a planned integration." });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Unexpected server error." });
});

app.listen(port, () => console.log(`GX Vibe running on port ${port}`));
