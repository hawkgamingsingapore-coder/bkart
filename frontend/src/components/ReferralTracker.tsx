"use client";

import { useEffect } from "react";
import { trackAffiliateClick } from "@/lib/api";
import { persistReferralCode, shouldRecordReferralClick } from "@/lib/referral";

export default function ReferralTracker() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const rawRef = params.get("ref") || params.get("aff") || params.get("partner");
    if (!rawRef) return;

    const saved = persistReferralCode(rawRef);
    if (saved && shouldRecordReferralClick(saved)) {
      void trackAffiliateClick(saved);
    }
  }, []);

  return null;
}
