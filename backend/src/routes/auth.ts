import crypto from "node:crypto";
import { Request, Response, Router } from "express";
import {
  AuthenticatedRequest,
  requireFirebaseAuth,
} from "../middleware/auth";
import { authRateLimit, isAllowedCorsOrigin } from "../middleware/security";
import { emitAdminEvent } from "../services/adminLiveHub";
import { recordUserLoginActivity } from "../services/dataStore";
import { signSessionToken } from "../services/sessionAuth";

const router = Router();

function getWebApiKey(): string | null {
  return process.env.FIREBASE_WEB_API_KEY?.trim() || null;
}

function getAllowedRedirectOrigin(rawRedirect?: string): string {
  const fallback =
    process.env.FRONTEND_URL?.trim() || "https://bkart.shop";
  if (!rawRedirect) return fallback;
  try {
    const parsed = new URL(rawRedirect);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isAllowedCorsOrigin(parsed.origin)
    ) {
      return parsed.origin;
    }
  } catch {
    // invalid redirect
  }
  return fallback;
}

function mapFirebaseAuthError(code?: string): string {
  const c = String(code || "").toUpperCase();
  if (c.includes("EMAIL_EXISTS")) {
    return "Is email se account already bana hai. Sign In karein.";
  }
  if (c.includes("INVALID_LOGIN_CREDENTIALS") || c.includes("INVALID_PASSWORD")) {
    return "Email ya password galat hai.";
  }
  if (c.includes("EMAIL_NOT_FOUND")) {
    return "Is email se koi account nahi mila. Create Account karein.";
  }
  if (c.includes("WEAK_PASSWORD")) {
    return "Password kam se kam 6 characters ka hona chahiye.";
  }
  if (c.includes("TOO_MANY_ATTEMPTS")) {
    return "Bahut baar galat try hua. Thodi der baad try karein.";
  }
  return "Authentication failed. Please check your details.";
}

router.get("/providers", (_req: Request, res: Response) => {
  const googleConfigured = Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
  res.json({
    emailEnabled: Boolean(getWebApiKey()),
    googleEnabled: googleConfigured,
  });
});

router.get(
  "/me",
  requireFirebaseAuth,
  (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  }
);

router.post("/signup", authRateLimit, async (req: Request, res: Response) => {
  try {
    const apiKey = getWebApiKey();
    if (!apiKey) {
      res.status(503).json({ error: "Auth service not configured on server." });
      return;
    }

    const email = String(req.body?.email ?? "").trim();
    const password = String(req.body?.password ?? "");
    const fullName = String(req.body?.fullName ?? "").trim().slice(0, 60);

    if (!email || password.length < 6) {
      res.status(400).json({
        error: "Valid email aur kam se kam 6 character password daalein.",
      });
      return;
    }

    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          returnSecureToken: true,
        }),
      }
    );

    const data = (await r.json()) as {
      localId?: string;
      email?: string;
      idToken?: string;
      error?: { message?: string };
    };

    if (!r.ok || !data.localId) {
      res.status(400).json({
        error: mapFirebaseAuthError(data.error?.message),
      });
      return;
    }

    if (fullName && data.idToken) {
      await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${encodeURIComponent(
          apiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            idToken: data.idToken,
            displayName: fullName,
            returnSecureToken: false,
          }),
        }
      ).catch(() => {});
    }

    const user = {
      uid: data.localId,
      email: data.email ?? email,
      displayName: fullName || email.split("@")[0],
      photoURL: null,
    };

    const token = signSessionToken(user);
    void recordUserLoginActivity(user);
    emitAdminEvent({
      kind: "USER_LOGIN",
      title: "New Customer Registered",
      detail: `${user.displayName || "Customer"} (${user.email})`,
    });
    res.status(201).json({ token, user });
  } catch (error) {
    console.error("[Auth POST /signup]", error);
    res.status(500).json({ error: "Could not create account." });
  }
});

router.post("/signin", authRateLimit, async (req: Request, res: Response) => {
  try {
    const apiKey = getWebApiKey();
    if (!apiKey) {
      res.status(503).json({ error: "Auth service not configured on server." });
      return;
    }

    const email = String(req.body?.email ?? "").trim();
    const password = String(req.body?.password ?? "");

    if (!email || !password) {
      res.status(400).json({ error: "Email aur password daalein." });
      return;
    }

    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          returnSecureToken: true,
        }),
      }
    );

    const data = (await r.json()) as {
      localId?: string;
      email?: string;
      displayName?: string;
      error?: { message?: string };
    };

    if (!r.ok || !data.localId) {
      res.status(401).json({
        error: mapFirebaseAuthError(data.error?.message),
      });
      return;
    }

    const user = {
      uid: data.localId,
      email: data.email ?? email,
      displayName: data.displayName || email.split("@")[0],
      photoURL: null,
    };

    const token = signSessionToken(user);
    void recordUserLoginActivity(user);
    emitAdminEvent({
      kind: "USER_LOGIN",
      title: "Customer Logged In",
      detail: `${user.displayName || "Customer"} (${user.email})`,
    });
    res.json({ token, user });
  } catch (error) {
    console.error("[Auth POST /signin]", error);
    res.status(500).json({ error: "Sign in failed." });
  }
});

router.post("/forgot-password", authRateLimit, async (req: Request, res: Response) => {
  try {
    const apiKey = getWebApiKey();
    if (!apiKey) {
      res.status(503).json({ error: "Auth service not configured on server." });
      return;
    }

    const email = String(req.body?.email ?? "").trim();
    if (!email) {
      res.status(400).json({ error: "Email address daalein." });
      return;
    }

    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestType: "PASSWORD_RESET",
          email,
        }),
      }
    );

    const data = (await r.json()) as { error?: { message?: string } };
    if (!r.ok) {
      res.status(400).json({
        error: mapFirebaseAuthError(data.error?.message),
      });
      return;
    }

    res.json({ sent: true });
  } catch (error) {
    console.error("[Auth POST /forgot-password]", error);
    res.status(500).json({ error: "Failed to send password reset email." });
  }
});

// Server-side Google OAuth 2.0 flow (Zero API keys in frontend!)
router.get("/google", (req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    res.status(503).json({
      error:
        "Google Login server par configure nahi hai (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET .env me add karein).",
    });
    return;
  }

  const originRedirect = getAllowedRedirectOrigin(
    typeof req.query.redirect === "string" ? req.query.redirect : undefined
  );
  const backendPublic =
    process.env.BACKEND_PUBLIC_URL?.trim().replace(/\/+$/, "") ||
    `${req.protocol}://${req.get("host")}`;
  const callbackUrl = `${backendPublic}/api/auth/google/callback`;

  const statePayload = Buffer.from(
    JSON.stringify({
      redirect: originRedirect,
      nonce: crypto.randomBytes(8).toString("hex"),
    }),
    "utf-8"
  ).toString("base64url");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    state: statePayload,
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

router.get("/google/callback", async (req: Request, res: Response) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const rawState = typeof req.query.state === "string" ? req.query.state : "";

  let redirectOrigin =
    process.env.FRONTEND_URL?.trim() || "http://localhost:3000";
  try {
    const parsedState = JSON.parse(
      Buffer.from(rawState, "base64url").toString("utf-8")
    ) as { redirect?: string };
    if (parsedState.redirect) {
      redirectOrigin = getAllowedRedirectOrigin(parsedState.redirect);
    }
  } catch {
    // use fallback redirectOrigin
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const apiKey = getWebApiKey();

  if (!code || !clientId || !clientSecret || !apiKey) {
    res.redirect(`${redirectOrigin}/?auth_error=google_failed`);
    return;
  }

  try {
    const backendPublic =
      process.env.BACKEND_PUBLIC_URL?.trim().replace(/\/+$/, "") ||
      `${req.protocol}://${req.get("host")}`;
    const callbackUrl = `${backendPublic}/api/auth/google/callback`;

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: callbackUrl,
        grant_type: "authorization_code",
      }),
    });

    const tokenJson = (await tokenRes.json()) as {
      id_token?: string;
      access_token?: string;
    };

    if (!tokenRes.ok || !tokenJson.id_token) {
      res.redirect(`${redirectOrigin}/?auth_error=google_token_failed`);
      return;
    }

    // Sign in / create user in Firebase Authentication via server-side IdP exchange
    const fbRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postBody: `id_token=${tokenJson.id_token}&providerId=google.com`,
          requestUri: redirectOrigin,
          returnIdpCredential: true,
          returnSecureToken: true,
        }),
      }
    );

    const fbJson = (await fbRes.json()) as {
      localId?: string;
      email?: string;
      displayName?: string;
      photoUrl?: string;
    };

    if (!fbRes.ok || !fbJson.localId) {
      res.redirect(`${redirectOrigin}/?auth_error=firebase_idp_failed`);
      return;
    }

    const loginUser = {
      uid: fbJson.localId,
      email: fbJson.email ?? null,
      displayName: fbJson.displayName ?? null,
      photoURL: fbJson.photoUrl ?? null,
    };
    const sessionToken = signSessionToken(loginUser);
    void recordUserLoginActivity(loginUser);
    emitAdminEvent({
      kind: "USER_LOGIN",
      title: "Customer Logged In (Google)",
      detail: `${loginUser.displayName || "Customer"} (${loginUser.email || loginUser.uid})`,
    });

    res.redirect(
      `${redirectOrigin}/?bkart_session=${encodeURIComponent(sessionToken)}`
    );
  } catch (error) {
    console.error("[Auth GET /google/callback]", error);
    res.redirect(`${redirectOrigin}/?auth_error=google_error`);
  }
});

export default router;
