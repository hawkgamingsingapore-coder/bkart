const REFERRAL_STORAGE_KEY = "bkart_ref_v1";
const REFERRAL_COOKIE_NAME = "bk_ref";
const REFERRAL_SESSION_CLICK_PREFIX = "bk_ref_clicked:";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredReferral {
  code: string;
  landedAt: number;
  expiresAt: number;
}

export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 24);
  return cleaned.length >= 3 ? cleaned : null;
}

export function persistReferralCode(rawCode: string): string | null {
  if (typeof window === "undefined") return null;
  const code = normalizeReferralCode(rawCode);
  if (!code) return null;

  const now = Date.now();
  const payload: StoredReferral = {
    code,
    landedAt: now,
    expiresAt: now + SEVEN_DAYS_MS,
  };

  try {
    localStorage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(payload));
  } catch {}

  try {
    const maxAgeSec = Math.floor(SEVEN_DAYS_MS / 1000);
    document.cookie = `${REFERRAL_COOKIE_NAME}=${encodeURIComponent(
      code
    )}; path=/; max-age=${maxAgeSec}; SameSite=Lax`;
  } catch {}

  return code;
}

export function readActiveReferralCode(): string | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = localStorage.getItem(REFERRAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredReferral>;
      if (parsed.code && (!parsed.expiresAt || parsed.expiresAt > Date.now())) {
        return normalizeReferralCode(parsed.code);
      }
      localStorage.removeItem(REFERRAL_STORAGE_KEY);
    }
  } catch {}

  try {
    const cookies = document.cookie ? document.cookie.split(";") : [];
    for (const part of cookies) {
      const [k, ...rest] = part.trim().split("=");
      if (k === REFERRAL_COOKIE_NAME) {
        return normalizeReferralCode(decodeURIComponent(rest.join("=")));
      }
    }
  } catch {}

  return null;
}

export function shouldRecordReferralClick(code: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const k = `${REFERRAL_SESSION_CLICK_PREFIX}${code}`;
    if (sessionStorage.getItem(k) === "1") return false;
    sessionStorage.setItem(k, "1");
    return true;
  } catch {
    return false;
  }
}
