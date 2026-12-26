"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ArrowRight, LogOut, ShoppingBag, Store, X } from "lucide-react";
import { getCurrentRouteKey, recordInternalRoute } from "@/lib/navigationHistory";

function isBaseHomeRoute(pathname: string): boolean {
  if (pathname !== "/") return false;
  if (typeof window === "undefined") return true;
  const params = new URLSearchParams(window.location.search);
  return !(params.get("search") || "").trim();
}

export default function HomeExitGuard() {
  const pathname = usePathname() || "/";
  const [exitPromptOpen, setExitPromptOpen] = useState(false);

  const prevPathnameRef = useRef<string>(pathname);
  const armedOnHomeRef = useRef<boolean>(false);
  const leavingRef = useRef<boolean>(false);
  const modalOpenRef = useRef<boolean>(false);

  useEffect(() => {
    modalOpenRef.current = exitPromptOpen;
  }, [exitPromptOpen]);

  // Record internal route visits so BackBar knows whether user arrived directly or from another B Kart page
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncRoute = () => {
      recordInternalRoute(getCurrentRouteKey());
    };
    syncRoute();
    window.addEventListener("popstate", syncRoute);
    return () => {
      window.removeEventListener("popstate", syncRoute);
    };
  }, [pathname]);

  const armHomeGuard = useCallback(() => {
    if (typeof window === "undefined") return;
    if (leavingRef.current || !isBaseHomeRoute(window.location.pathname)) {
      armedOnHomeRef.current = false;
      return;
    }

    const currentState =
      window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};

    if ((currentState as { bkartExitGuard?: boolean }).bkartExitGuard) {
      armedOnHomeRef.current = true;
      return;
    }

    try {
      window.history.pushState(
        { ...currentState, bkartExitGuard: true },
        "",
        window.location.href
      );
      armedOnHomeRef.current = true;
    } catch {
      // ignore restricted history environments
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const onHomeNow = isBaseHomeRoute(pathname);
    prevPathnameRef.current = pathname;

    if (!onHomeNow) {
      armedOnHomeRef.current = false;
      setExitPromptOpen(false);
      return;
    }

    // Attempt immediately (succeeds when navigated internally or after user interaction)
    armHomeGuard();

    // Also arm on first user gesture so Chrome's History Manipulation Intervention honors pushState on mobile
    const armOnInteraction = () => {
      if (!leavingRef.current && window.location.pathname === "/") {
        armHomeGuard();
      }
    };

    window.addEventListener("pointerdown", armOnInteraction, { passive: true });
    window.addEventListener("touchstart", armOnInteraction, { passive: true });
    window.addEventListener("keydown", armOnInteraction, { passive: true });
    window.addEventListener("scroll", armOnInteraction, { passive: true });

    return () => {
      window.removeEventListener("pointerdown", armOnInteraction);
      window.removeEventListener("touchstart", armOnInteraction);
      window.removeEventListener("keydown", armOnInteraction);
      window.removeEventListener("scroll", armOnInteraction);
    };
  }, [pathname, armHomeGuard]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = (event: PopStateEvent) => {
      if (leavingRef.current) return;

      const poppedState =
        event.state && typeof event.state === "object"
          ? (event.state as { bkartExitGuard?: boolean })
          : null;

      // Returning back onto our armed Home state from a sub-page (e.g. /product/...) must NOT trigger exit popup
      if (poppedState?.bkartExitGuard) {
        if (isBaseHomeRoute(window.location.pathname)) {
          armedOnHomeRef.current = true;
          prevPathnameRef.current = "/";
        }
        return;
      }

      // Trigger exit confirmation only when user pressed Back while standing on Home with guard armed
      if (
        prevPathnameRef.current === "/" &&
        isBaseHomeRoute(window.location.pathname) &&
        armedOnHomeRef.current
      ) {
        // Re-push the guard state so the user remains safely on Home until they confirm exit
        try {
          window.history.pushState(
            { ...(event.state || {}), bkartExitGuard: true },
            "",
            window.location.href
          );
          armedOnHomeRef.current = true;
        } catch {
          // ignore
        }

        if (!modalOpenRef.current) {
          setExitPromptOpen(true);
        }
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const handleStay = useCallback(() => {
    setExitPromptOpen(false);
    armHomeGuard();
  }, [armHomeGuard]);

  const handleConfirmLeave = useCallback(() => {
    setExitPromptOpen(false);
    leavingRef.current = true;
    if (typeof window === "undefined") return;

    try {
      if (window.history.length > 2) {
        window.history.go(-2);
      } else {
        window.history.back();
      }
    } catch {
      // ignore
    }

    // Fallback for standalone tabs / restricted WebViews
    setTimeout(() => {
      if (!leavingRef.current) return;
      try {
        window.close();
      } catch {
        // ignore
      }
      leavingRef.current = false;
    }, 350);
  }, []);

  useEffect(() => {
    if (!exitPromptOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleStay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exitPromptOpen, handleStay]);

  if (!exitPromptOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bkart-exit-title"
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4"
      onClick={handleStay}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#FFDE00] px-4 py-3.5 flex items-center justify-between border-b border-amber-300">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-[#111827] text-[#FFDE00] flex items-center justify-center shadow-sm">
              <Store className="w-4 h-4" />
            </span>
            <div>
              <h2
                id="bkart-exit-title"
                className="text-sm sm:text-base font-black text-[#111827] leading-tight"
              >
                Kya aap site chhodna chahte hain?
              </h2>
              <p className="text-[11px] font-bold text-[#111827]/75">
                B Kart Deal Store • Cash on Delivery Available
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleStay}
            aria-label="Close"
            className="h-7 w-7 rounded-lg bg-black/10 hover:bg-black/20 flex items-center justify-center text-[#111827] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5">
            <ShoppingBag className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <p className="text-xs font-semibold text-gray-700 leading-relaxed">
              Abhi best deals aur sirf <strong className="text-gray-900">₹108 booking COD</strong> offers chal rahe hain. Kya aap sach mein B Kart se bahar jaana chahte hain?
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={handleStay}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#111827] hover:bg-slate-800 text-[#FFDE00] font-black py-3 text-sm transition shadow-md active:scale-[0.99]"
            >
              <span>Nahi, Shopping Jaari Rakhein</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleConfirmLeave}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 font-bold py-2.5 text-xs sm:text-sm transition active:scale-[0.99]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Haan, Site Chhod Dein</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
