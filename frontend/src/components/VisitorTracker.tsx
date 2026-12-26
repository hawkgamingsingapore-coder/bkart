"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { API_BASE } from "@/lib/api";

const VISITOR_ID_KEY = "bkart_visitor_id";
const LAST_PING_SESSION_KEY = "bkart_visitor_ping_at";
const HEARTBEAT_INTERVAL_MS = 3 * 60 * 1000;

function getOrCreateVisitorId(): string {
  try {
    let existing = localStorage.getItem(VISITOR_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    existing =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(VISITOR_ID_KEY, existing);
    return existing;
  } catch {
    return "";
  }
}

export default function VisitorTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (pathname?.startsWith("/admin")) return;

    try {
      const lastPing = Number(sessionStorage.getItem(LAST_PING_SESSION_KEY) || "0");
      if (Date.now() - lastPing < HEARTBEAT_INTERVAL_MS) return;
      sessionStorage.setItem(LAST_PING_SESSION_KEY, String(Date.now()));
    } catch {}

    const visitorId = getOrCreateVisitorId();
    fetch(`${API_BASE}/api/analytics/visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId, path: pathname || "/" }),
      keepalive: true,
    }).catch(() => {});
  }, [pathname]);

  return null;
}
