"use client";

import React, { useEffect, useState } from "react";

export default function SplashScreen() {
  const [phase, setPhase] = useState<"visible" | "fading" | "hidden">("visible");

  useEffect(() => {
    try {
      if (sessionStorage.getItem("bkart_splash_seen") === "1") {
        setPhase("hidden");
        return;
      }
      sessionStorage.setItem("bkart_splash_seen", "1");
    } catch {}

    const fadeTimer = setTimeout(() => setPhase("fading"), 450);
    const hideTimer = setTimeout(() => setPhase("hidden"), 750);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, []);

  if (phase === "hidden") return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#FFDE00] transition-all duration-500 ${
        phase === "fading"
          ? "opacity-0 -translate-y-3 pointer-events-none"
          : "opacity-100 translate-y-0"
      }`}
    >
      <div className="animate-logo-intro flex flex-col items-center px-6 text-center">
        <div className="relative h-40 w-56 sm:h-48 sm:w-64 overflow-hidden flex items-center justify-center">
          <img
            src="/bkart-logo.jpg"
            alt="B Kart Logo"
            className="w-full scale-[1.12] object-cover object-center"
          />
        </div>

        <p className="mt-1 text-xs sm:text-sm font-black uppercase tracking-[0.22em] text-bkart-ink">
          Weekly Deals • Fast Shopping
        </p>

        <div className="mt-4 h-1.5 w-44 overflow-hidden rounded-full bg-black/15">
          <div className="animate-splash-bar h-full rounded-full bg-bkart-ink" />
        </div>
      </div>
    </div>
  );
}
