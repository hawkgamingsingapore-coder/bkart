import { CustomerAddress } from "@/types";
import {
  CHECKOUT_ADDRESS_KEY,
  SAVED_ADDRESS_KEY,
  SAVED_ADDRESS_UID_PREFIX,
} from "./storageKeys";

interface StoredAddressEnvelope {
  uid?: string | null;
  address: CustomerAddress;
  updatedAt?: number;
}

function normalizeAddress(raw: Partial<CustomerAddress> | null | undefined): CustomerAddress | null {
  if (!raw || typeof raw !== "object") return null;
  const normalized: CustomerAddress = {
    fullName: typeof raw.fullName === "string" ? raw.fullName : "",
    phone: typeof raw.phone === "string" ? raw.phone : "",
    email: typeof raw.email === "string" ? raw.email : "",
    addressLine1: typeof raw.addressLine1 === "string" ? raw.addressLine1 : "",
    addressLine2: typeof raw.addressLine2 === "string" ? raw.addressLine2 : "",
    city: typeof raw.city === "string" ? raw.city : "",
    state: typeof raw.state === "string" ? raw.state : "",
    pincode: typeof raw.pincode === "string" ? raw.pincode : "",
  };
  const hasAnyValue = Object.values(normalized).some((v) => v.trim().length > 0);
  return hasAnyValue ? normalized : null;
}

export function isAddressComplete(a?: Partial<CustomerAddress> | null): boolean {
  if (!a) return false;
  return Boolean(
    a.fullName?.trim() &&
      a.phone?.trim().length === 10 &&
      a.pincode?.trim().length === 6 &&
      a.state?.trim() &&
      a.city?.trim() &&
      a.addressLine1?.trim()
  );
}

export function readLocalSavedAddressWithMeta(uid?: string | null): {
  address: CustomerAddress | null;
  updatedAt: number;
} {
  if (typeof window === "undefined") return { address: null, updatedAt: 0 };

  // 1. User-scoped localStorage (if uid is known)
  if (uid) {
    try {
      const perUidRaw = localStorage.getItem(`${SAVED_ADDRESS_UID_PREFIX}${uid}`);
      if (perUidRaw) {
        const parsed = JSON.parse(perUidRaw) as StoredAddressEnvelope;
        const addr = normalizeAddress(parsed?.address ?? (parsed as unknown as Partial<CustomerAddress>));
        if (addr) {
          return { address: addr, updatedAt: parsed?.updatedAt || 0 };
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  // 2. Last-active localStorage envelope (only if uid matches or uid is still loading)
  try {
    const lsRaw = localStorage.getItem(SAVED_ADDRESS_KEY);
    if (lsRaw) {
      const parsed = JSON.parse(lsRaw) as StoredAddressEnvelope;
      const matchesUser = !uid || !parsed?.uid || parsed.uid === uid;
      if (matchesUser) {
        const addr = normalizeAddress(parsed?.address ?? (parsed as unknown as Partial<CustomerAddress>));
        if (addr) {
          return { address: addr, updatedAt: parsed?.updatedAt || 0 };
        }
      }
    }
  } catch {
    // ignore parse errors
  }

  // 3. Current-session fallback
  try {
    const ssRaw = sessionStorage.getItem(CHECKOUT_ADDRESS_KEY);
    if (ssRaw) {
      const parsed = JSON.parse(ssRaw) as Partial<CustomerAddress>;
      const addr = normalizeAddress(parsed);
      if (addr) {
        return { address: addr, updatedAt: 0 };
      }
    }
  } catch {
    // ignore parse errors
  }

  return { address: null, updatedAt: 0 };
}

export function readLocalSavedAddress(uid?: string | null): CustomerAddress | null {
  return readLocalSavedAddressWithMeta(uid).address;
}

export function writeLocalSavedAddress(
  address: Partial<CustomerAddress>,
  uid?: string | null
): void {
  if (typeof window === "undefined") return;
  const normalized = normalizeAddress(address);
  if (!normalized) return;

  const envelope: StoredAddressEnvelope = {
    uid: uid ?? null,
    address: normalized,
    updatedAt: Date.now(),
  };

  try {
    sessionStorage.setItem(CHECKOUT_ADDRESS_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }

  try {
    localStorage.setItem(SAVED_ADDRESS_KEY, JSON.stringify(envelope));
    if (uid) {
      localStorage.setItem(`${SAVED_ADDRESS_UID_PREFIX}${uid}`, JSON.stringify(envelope));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function clearSessionSavedAddress(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(CHECKOUT_ADDRESS_KEY);
  } catch {}
  try {
    localStorage.removeItem(SAVED_ADDRESS_KEY);
  } catch {}
}
