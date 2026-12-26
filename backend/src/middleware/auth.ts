import crypto from "node:crypto";
import { NextFunction, Request, Response } from "express";
import {
  VerifiedFirebaseUser,
  verifyFirebaseIdToken,
} from "../config/firebase";
import {
  clearAdminAuthFailure,
  isAdminAuthBlocked,
  recordAdminAuthFailure,
} from "./security";
import {
  timingSafeKeyMatch,
  verifySessionToken,
} from "../services/sessionAuth";

export interface AuthenticatedRequest extends Request {
  user?: VerifiedFirebaseUser;
}

const TOKEN_CACHE_TTL_MS = 120_000;
const verifiedTokenCache = new Map<
  string,
  { user: VerifiedFirebaseUser; expiresAt: number }
>();

export async function resolveAuthenticatedUser(
  req: Request
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.header("Authorization") || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token) return null;

  // 1. Verify B Kart backend HMAC session token
  const session = verifySessionToken(token);
  if (session) {
    return {
      uid: session.uid,
      email: session.email,
      displayName: session.displayName,
    };
  }

  // 2. Check short-lived RAM token cache for fast order creation & polling
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  const cached = verifiedTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  // 3. Fallback: verify Firebase ID token if provided
  const verified = await verifyFirebaseIdToken(token);
  if (verified) {
    if (verifiedTokenCache.size > 500) {
      verifiedTokenCache.clear();
    }
    verifiedTokenCache.set(tokenHash, {
      user: verified,
      expiresAt: now + TOKEN_CACHE_TTL_MS,
    });
  }
  return verified;
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: "Please login first to continue." });
    return;
  }

  req.user = user;
  next();
}

export function requireAdminKey(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const block = isAdminAuthBlocked(req);
  if (block.blocked) {
    res.setHeader("Retry-After", String(block.retryAfterSec));
    res.status(429).json({
      error: "Too many invalid admin key attempts. Try again in 15 minutes.",
    });
    return;
  }

  const configuredKey = process.env.ADMIN_KEY?.trim();
  if (!configuredKey) {
    res.status(503).json({ error: "Admin access is not configured on server." });
    return;
  }

  const providedKey = req.header("x-admin-key") || "";
  if (!providedKey || !timingSafeKeyMatch(providedKey, configuredKey)) {
    recordAdminAuthFailure(req);
    res.status(401).json({ error: "Invalid or missing admin key." });
    return;
  }

  clearAdminAuthFailure(req);
  next();
}
