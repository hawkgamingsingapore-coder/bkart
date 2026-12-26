import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { cert, getApps, initializeApp, ServiceAccount } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Firestore, getFirestore } from "firebase-admin/firestore";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on older runtimes
}

const RTDB_TIMEOUT_MS = 12_000;

let firestoreDb: Firestore | null = null;
let firestoreEnabled = false;
let initAttempted = false;

export function initFirebase(): {
  db: Firestore | null;
  enabled: boolean;
  rtdbEnabled: boolean;
} {
  const rtdbUrl = process.env.FIREBASE_DATABASE_URL?.trim();
  const rtdbSecret = process.env.FIREBASE_DATABASE_SECRET?.trim();
  const rtdbEnabled = Boolean(rtdbUrl && rtdbSecret);

  if (initAttempted) {
    return { db: firestoreDb, enabled: firestoreEnabled, rtdbEnabled };
  }
  initAttempted = true;

  if (rtdbEnabled) {
    console.log(`[Firebase RTDB] Connected to ${rtdbUrl}`);
  }

  try {
    const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
    const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
    const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY?.trim();

    if (serviceAccountPath) {
      const resolvedPath = path.resolve(process.cwd(), serviceAccountPath);
      if (fs.existsSync(resolvedPath)) {
        const serviceAccount = JSON.parse(
          fs.readFileSync(resolvedPath, "utf-8")
        ) as ServiceAccount;
        if (getApps().length === 0) {
          initializeApp({ credential: cert(serviceAccount) });
        }
        firestoreDb = getFirestore();
        firestoreEnabled = true;
        console.log("[Firebase Firestore] Connected via serviceAccountKey file.");
        return { db: firestoreDb, enabled: true, rtdbEnabled };
      }
    }

    if (projectId && clientEmail && privateKeyRaw) {
      const privateKey = privateKeyRaw.replace(/\\n/g, "\n");
      if (getApps().length === 0) {
        initializeApp({
          credential: cert({
            projectId,
            clientEmail,
            privateKey,
          }),
        });
      }
      firestoreDb = getFirestore();
      firestoreEnabled = true;
      console.log(`[Firebase Firestore] Connected to project: ${projectId}`);
      return { db: firestoreDb, enabled: true, rtdbEnabled };
    }

    if (!rtdbEnabled) {
      console.log(
        "[Firebase] Credentials not set yet — running with local JSON fallback store (backend/data/store.json)."
      );
    } else {
      console.log(
        "[Firebase Firestore] Service account not set — using RTDB for all collections until Firestore Service Account is added."
      );
    }
    return { db: null, enabled: false, rtdbEnabled };
  } catch (error) {
    console.error("[Firebase] Initialization failed, falling back:", error);
    return { db: null, enabled: false, rtdbEnabled };
  }
}

export function isFirebaseConnected(): boolean {
  return firestoreEnabled;
}

export function isRtdbConnected(): boolean {
  return Boolean(
    process.env.FIREBASE_DATABASE_URL?.trim() &&
      process.env.FIREBASE_DATABASE_SECRET?.trim()
  );
}

function getRtdbEndpoint(nodePath: string): string | null {
  const baseUrl = process.env.FIREBASE_DATABASE_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.FIREBASE_DATABASE_SECRET?.trim();
  if (!baseUrl || !secret) return null;
  const cleanPath = nodePath.replace(/^\/+/, "");
  return `${baseUrl}/${cleanPath}.json?auth=${encodeURIComponent(secret)}`;
}

export async function rtdbGet<T>(nodePath: string): Promise<T | null> {
  const url = getRtdbEndpoint(nodePath);
  if (!url) return null;
  const res = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(RTDB_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`RTDB GET failed (${res.status}) for ${nodePath}`);
  }
  return (await res.json()) as T | null;
}

export async function rtdbPut<T>(nodePath: string, data: T): Promise<T> {
  const url = getRtdbEndpoint(nodePath);
  if (!url) {
    throw new Error("RTDB is not configured.");
  }
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(RTDB_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`RTDB PUT failed (${res.status}) for ${nodePath}`);
  }
  return (await res.json()) as T;
}

export async function rtdbPatch(
  nodePath: string,
  partial: Record<string, unknown>
): Promise<void> {
  const url = getRtdbEndpoint(nodePath);
  if (!url) {
    throw new Error("RTDB is not configured.");
  }
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(partial),
    signal: AbortSignal.timeout(RTDB_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`RTDB PATCH failed (${res.status}) for ${nodePath}`);
  }
}

export async function rtdbDelete(nodePath: string): Promise<void> {
  const url = getRtdbEndpoint(nodePath);
  if (!url) return;
  const res = await fetch(url, {
    method: "DELETE",
    signal: AbortSignal.timeout(RTDB_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`RTDB DELETE failed (${res.status}) for ${nodePath}`);
  }
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  displayName: string | null;
}

export async function verifyFirebaseIdToken(
  idToken: string
): Promise<VerifiedFirebaseUser | null> {
  if (!idToken) return null;

  initFirebase();

  if (firestoreEnabled && getApps().length > 0) {
    try {
      const decoded = await getAuth().verifyIdToken(idToken);
      return {
        uid: decoded.uid,
        email: decoded.email ?? null,
        displayName:
          typeof decoded.name === "string" ? decoded.name : null,
      };
    } catch {
      return null;
    }
  }

  const webApiKey = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (!webApiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        webApiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        displayName?: string;
      }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: user.email ?? null,
      displayName: user.displayName ?? null,
    };
  } catch {
    return null;
  }
}
