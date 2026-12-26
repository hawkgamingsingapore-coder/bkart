"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import {
  canGoBackInternally,
  getPreviousInternalRoute,
  popInternalRoute,
} from "@/lib/navigationHistory";

interface BackBarProps {
  label?: string;
  fallbackHref?: string;
  rightText?: string;
}

export default function BackBar({
  label = "Back",
  fallbackHref = "/",
  rightText,
}: BackBarProps) {
  const router = useRouter();

  const handleBack = () => {
    if (typeof window === "undefined") {
      router.push(fallbackHref);
      return;
    }

    if (canGoBackInternally()) {
      const startHref = window.location.href;
      const targetFallback = getPreviousInternalRoute() || fallbackHref;
      popInternalRoute();
      router.back();

      // Safety fallback for mobile in-app browsers where history.back() stalls
      window.setTimeout(() => {
        if (window.location.href === startHref) {
          router.push(targetFallback);
        }
      }, 280);
      return;
    }

    // Opened directly (e.g. from external ad / WhatsApp / Telegram) -> go straight to Home/fallback
    router.push(fallbackHref);
  };

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 border border-gray-200 shadow-card">
      <button
        type="button"
        onClick={handleBack}
        className="inline-flex items-center gap-1.5 rounded-md bg-gray-100 hover:bg-bkart-yellow/50 px-2.5 py-1 text-xs font-extrabold text-bkart-ink transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>{label}</span>
      </button>

      {rightText && (
        <span className="truncate text-[11px] font-semibold text-gray-500">
          {rightText}
        </span>
      )}
    </div>
  );
}
