"use client";

import React, { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";

interface CountdownTimerProps {
  remainingMs?: number;
  saleEndsAt?: string | null;
  compact?: boolean;
  freshCycleOnLoad?: boolean;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatRemaining(ms: number) {
  if (ms <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, expired: false };
}

export default function CountdownTimer({
  remainingMs,
  saleEndsAt,
  compact = false,
  freshCycleOnLoad = false,
}: CountdownTimerProps) {
  const initialMs = freshCycleOnLoad
    ? SEVEN_DAYS_MS
    : typeof remainingMs === "number"
      ? remainingMs
      : saleEndsAt
        ? Math.max(0, new Date(saleEndsAt).getTime() - Date.now())
        : 0;

  const anchorRef = useRef<number>(Date.now());
  const baseRemainingRef = useRef<number>(initialMs);
  const [displayMs, setDisplayMs] = useState<number>(initialMs);

  useEffect(() => {
    const nextBase = freshCycleOnLoad
      ? SEVEN_DAYS_MS
      : typeof remainingMs === "number"
        ? remainingMs
        : saleEndsAt
          ? Math.max(0, new Date(saleEndsAt).getTime() - Date.now())
          : 0;

    anchorRef.current = Date.now();
    baseRemainingRef.current = nextBase;
    setDisplayMs(nextBase);

    const id = setInterval(() => {
      const elapsed = Date.now() - anchorRef.current;
      setDisplayMs(Math.max(0, baseRemainingRef.current - elapsed));
    }, 1000);

    return () => clearInterval(id);
  }, [remainingMs, saleEndsAt, freshCycleOnLoad]);

  if (!freshCycleOnLoad && !saleEndsAt && typeof remainingMs !== "number") {
    return null;
  }

  const { days, hours, minutes, seconds, expired } = formatRemaining(displayMs);

  if (expired && !freshCycleOnLoad) {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-600">
        Moving to All Products...
      </span>
    );
  }

  const pad = (n: number) => String(n).padStart(2, "0");

  if (compact) {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-yellow-100/90 border border-amber-300 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-bkart-ink tabular-nums">
        <Clock className="h-3 w-3 text-red-600 shrink-0" />
        {days}d {pad(hours)}h {pad(minutes)}m {pad(seconds)}s
      </span>
    );
  }

  return (
    <div className="inline-flex items-center gap-2 rounded-md bg-bkart-ink px-3 py-1.5 text-xs font-bold text-white shadow-sm tabular-nums">
      <span className="h-2 w-2 rounded-full bg-green-400 animate-pulse shrink-0" />
      <span className="text-gray-200">LIVE</span>
      <span className="font-mono text-bkart-yellow">
        {days}d : {pad(hours)}h : {pad(minutes)}m : {pad(seconds)}s
      </span>
    </div>
  );
}
