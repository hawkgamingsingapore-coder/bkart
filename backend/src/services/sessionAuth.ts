import crypto from "node:crypto";

export interface SessionPayload {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL?: string | null;
  exp: number;
}

function getSigningSecret(): string {
  const secret =
    process.env.SESSION_SECRET?.trim() ||
    process.env.FIREBASE_DATABASE_SECRET?.trim() ||
    process.env.ADMIN_KEY?.trim();

  if (!secret) {
    throw new Error(
      "Server signing secret is not configured (set SESSION_SECRET in backend .env)."
    );
  }
  return secret;
}

export function signSessionToken(
  user: Omit<SessionPayload, "exp">,
  ttlSeconds = 30 * 24 * 60 * 60
): string {
  const payload: SessionPayload = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, providedSig] = token.split(".");
  if (!encoded || !providedSig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(encoded)
      .digest("base64url");

    const a = Buffer.from(providedSig, "utf-8");
    const b = Buffer.from(expectedSig, "utf-8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf-8")
    ) as SessionPayload;

    if (!parsed.uid || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function timingSafeKeyMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
