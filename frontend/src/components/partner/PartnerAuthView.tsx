"use client";

import React, { useCallback, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  IndianRupee,
  Link2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  User,
  Wallet,
  Zap,
} from "lucide-react";
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from "firebase/auth";
import { partnerAuth } from "@/lib/firebase";
import { registerAffiliatePartner } from "@/lib/api";
import { AffiliateMeResponse } from "@/types";

interface PartnerAuthViewProps {
  onRegisteredSuccess: (res: AffiliateMeResponse) => void;
  onBusyChange?: (busy: boolean) => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || "";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password") {
    return "Email ya password galat hai. Dobara check karein.";
  }
  if (code === "auth/user-not-found") {
    return "Is email se koi Partner account nahi mila. Pehle Sign Up karein.";
  }
  if (code === "auth/email-already-in-use") {
    return "Yeh email pehle se registered hai. Upar Partner Login tab use karein.";
  }
  if (code === "auth/weak-password") {
    return "Password kam se kam 6 characters ka hona chahiye.";
  }
  if (code === "auth/invalid-email") {
    return "Valid email address enter karein.";
  }
  if (code === "auth/too-many-requests") {
    return "Bahut zyada failed attempts. Kuch seconds baad retry karein.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Firebase Email/Password login abhi enable nahi hai. Admin se Email/Password auth ON karwayein.";
  }
  return err instanceof Error ? err.message : "Authentication fail ho gaya. Dobara try karein.";
}

export default function PartnerAuthView({
  onRegisteredSuccess,
  onBusyChange,
}: PartnerAuthViewProps) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  const [fullName, setFullName] = useState("");
  const [telegramHandle, setTelegramHandle] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");

  const handleInputFocus = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 180);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    const email = loginEmail.trim();
    if (!email || !loginPassword) {
      setError("Email aur password dono enter karein.");
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(partnerAuth, email, loginPassword);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    setError(null);
    setInfoMsg(null);
    const email = loginEmail.trim();
    if (!email || !email.includes("@")) {
      setError("Password reset link bhejne ke liye pehle apna Email enter karein.");
      return;
    }
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(partnerAuth, email);
      setInfoMsg(
        `Password reset link ${email} par bhej diya gaya hai (Spam folder bhi check karein).`
      );
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const cleanName = fullName.trim();
    const cleanTg = telegramHandle.trim().replace(/^@+/, "");
    const cleanEmail = signupEmail.trim();

    if (cleanName.length < 2) {
      setError("Apna poora naam likhein (kam se kam 2 characters).");
      return;
    }
    if (cleanTg.length < 3) {
      setError("Valid Telegram username likhein (e.g. @your_telegram).");
      return;
    }
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setError("Valid Email address enter karein.");
      return;
    }
    if (signupPassword.length < 6) {
      setError("Password kam se kam 6 characters ka rakhein.");
      return;
    }

    setSubmitting(true);
    onBusyChange?.(true);
    try {
      const cred = await createUserWithEmailAndPassword(partnerAuth, cleanEmail, signupPassword);
      const [, token] = await Promise.all([
        updateProfile(cred.user, { displayName: cleanName }).catch(() => {}),
        cred.user.getIdToken(),
      ]);

      const res = await registerAffiliatePartner(
        {
          fullName: cleanName,
          telegramHandle: `@${cleanTg}`,
        },
        token
      );
      onRegisteredSuccess(res);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
      onBusyChange?.(false);
    }
  };

  const inputCls =
    "w-full pl-10 pr-3.5 py-2.5 sm:py-2.5 rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white text-base sm:text-sm text-slate-900 placeholder:text-slate-400 scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50 focus:border-amber-500 transition";

  return (
    <div className="min-h-[100dvh] bg-[#0B0F1A] text-white flex flex-col overflow-x-clip relative">
      {/* Warm Yellow-Amber Ambient Accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(255,222,0,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(245,158,11,0.12),transparent_55%)]"
      />

      {/* Standalone Partner Header */}
      <header className="relative z-20 border-b border-white/10 bg-[#111827]/95 backdrop-blur-md sticky top-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="bg-[#FFDE00] text-[#111827] rounded-xl px-2.5 py-1 shadow-sm flex items-center shrink-0 font-black text-sm tracking-tight">
              B Kart
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[#FFDE00]/15 text-[#FFDE00] border border-[#FFDE00]/30">
                  Partners
                </span>
                <span className="hidden xs:inline-block text-[10px] font-bold text-emerald-300">
                  • 30% Online Cut
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block mt-0.5 truncate">
                Creator &amp; Telegram Affiliate Control Desk
              </p>
            </div>
          </div>

          <Link
            href="/"
            className="shrink-0 text-xs font-bold text-slate-200 hover:text-[#FFDE00] border border-white/15 hover:border-[#FFDE00]/40 bg-white/[0.04] px-3 py-1.5 rounded-xl transition"
          >
            Visit Store →
          </Link>
        </div>
      </header>

      {/* Main Content — Mobile keeps Compact Strip + Login/Signup immediately at Top */}
      <div className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-4 pb-44 lg:py-12">
        {/* Compact Mobile Hero Strip */}
        <div className="lg:hidden mb-4 text-center space-y-2.5">
          <div className="inline-flex items-center gap-1.5 bg-[#FFDE00]/15 border border-[#FFDE00]/35 text-[#FFDE00] px-3 py-1 rounded-full text-[10px] font-extrabold tracking-wide">
            <Sparkles className="w-3 h-3" />
            30% CUT ON ONLINE PAID AMOUNT
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight leading-snug">
            B Kart{" "}
            <span className="text-[#FFDE00]">Partner Desk</span>
          </h1>
          <div className="grid grid-cols-3 gap-2 max-w-md mx-auto">
            <div className="bg-white/[0.06] border border-white/10 rounded-xl px-2 py-2">
              <p className="text-xs font-black text-[#FFDE00]">30% Cut</p>
              <p className="text-[10px] text-slate-300 mt-0.5">Online Paid Par</p>
            </div>
            <div className="bg-white/[0.06] border border-white/10 rounded-xl px-2 py-2">
              <p className="text-xs font-black text-amber-300">Auto Code</p>
              <p className="text-[10px] text-slate-300 mt-0.5">Instant Link</p>
            </div>
            <div className="bg-white/[0.06] border border-white/10 rounded-xl px-2 py-2">
              <p className="text-xs font-black text-emerald-300">Min ₹200</p>
              <p className="text-[10px] text-slate-300 mt-0.5">UPI Withdraw</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-center">
          {/* Email & Password Auth Card */}
          <div className="order-1 lg:order-2 lg:col-span-6 w-full">
            <div className="bg-white text-slate-900 rounded-3xl shadow-2xl shadow-black/50 border border-slate-200/90 p-5 sm:p-7 max-w-md mx-auto w-full">
              <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-2xl mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition ${
                    mode === "login"
                      ? "bg-[#111827] text-[#FFDE00] shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Partner Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("signup");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition ${
                    mode === "signup"
                      ? "bg-[#FFDE00] text-[#111827] shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  New Partner Sign Up
                </button>
              </div>

              {error && (
                <div className="mb-4 flex items-start gap-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2.5 text-xs font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {infoMsg && (
                <div className="mb-4 flex items-start gap-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3.5 py-2.5 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{infoMsg}</span>
                </div>
              )}

              {mode === "login" ? (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <h2 className="text-lg font-black text-slate-900">
                      Partner Dashboard Login
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Apna registered Email aur Password daal kar dashboard kholein.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="partner-login-email"
                      className="block text-xs font-bold text-slate-800 mb-1.5"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="partner-login-email"
                        type="email"
                        required
                        autoComplete="email"
                        inputMode="email"
                        enterKeyHint="next"
                        onFocus={handleInputFocus}
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="partner@example.com"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="partner-login-password"
                        className="text-xs font-bold text-slate-800"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={handleResetPassword}
                        disabled={submitting}
                        className="text-xs font-bold text-amber-700 hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="partner-login-password"
                        type={showPass ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        enterKeyHint="done"
                        onFocus={handleInputFocus}
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Apna password likhein"
                        className={`${inputCls} pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      >
                        {showPass ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-[#111827] hover:bg-slate-800 active:scale-[0.99] text-[#FFDE00] font-extrabold py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 transition disabled:opacity-60 shadow-lg shadow-slate-950/20"
                  >
                    {submitting ? "Signing in..." : "Login to Partner Dashboard"}
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <p className="text-center text-xs text-slate-500 pt-1">
                    Naye partner hain?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("signup");
                        setError(null);
                        setInfoMsg(null);
                      }}
                      className="font-extrabold text-amber-700 hover:underline"
                    >
                      10-sec mein Free Account Banayein →
                    </button>
                  </p>
                </form>
              ) : (
                <form onSubmit={handleSignup} className="space-y-3.5">
                  <div>
                    <h2 className="text-lg font-black text-slate-900">
                      Create Partner Account
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      4 details daalein — aapka unique <strong className="text-slate-800">30% link</strong> turant ban jayega.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="partner-signup-name"
                      className="block text-xs font-bold text-slate-800 mb-1"
                    >
                      Full Name *
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="partner-signup-name"
                        type="text"
                        required
                        autoComplete="name"
                        enterKeyHint="next"
                        onFocus={handleInputFocus}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Rahul Sharma"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="partner-signup-telegram"
                      className="block text-xs font-bold text-slate-800 mb-1"
                    >
                      Telegram ID / Username *
                    </label>
                    <div className="relative">
                      <AtSign className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="partner-signup-telegram"
                        type="text"
                        required
                        autoCapitalize="none"
                        autoCorrect="off"
                        enterKeyHint="next"
                        onFocus={handleInputFocus}
                        value={telegramHandle}
                        onChange={(e) => setTelegramHandle(e.target.value)}
                        placeholder="@your_telegram"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="partner-signup-email"
                      className="block text-xs font-bold text-slate-800 mb-1"
                    >
                      Email Address *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="partner-signup-email"
                        type="email"
                        required
                        autoComplete="email"
                        inputMode="email"
                        enterKeyHint="next"
                        onFocus={handleInputFocus}
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="partner@example.com"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="partner-signup-password"
                      className="block text-xs font-bold text-slate-800 mb-1"
                    >
                      Create Password * (min 6 characters)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="partner-signup-password"
                        type={showPass ? "text" : "password"}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        enterKeyHint="done"
                        onFocus={handleInputFocus}
                        value={signupPassword}
                        onChange={(e) => setSignupPassword(e.target.value)}
                        placeholder="Kam se kam 6 characters"
                        className={`${inputCls} pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      >
                        {showPass ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-[#FFDE00] hover:bg-yellow-400 active:scale-[0.99] text-[#111827] border border-amber-400 font-black py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 transition disabled:opacity-60 shadow-lg shadow-yellow-500/20"
                  >
                    {submitting ? "Activating Account..." : "Join Partner Program (30%)"}
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <p className="text-center text-xs text-slate-500 pt-1">
                    Pehle se account hai?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("login");
                        setError(null);
                        setInfoMsg(null);
                      }}
                      className="font-extrabold text-slate-900 hover:underline"
                    >
                      Login Karein →
                    </button>
                  </p>
                </form>
              )}
            </div>
          </div>

          {/* Value Proposition & Commission Rule */}
          <div className="order-2 lg:order-1 lg:col-span-6 space-y-5 lg:space-y-6">
            <div className="hidden lg:inline-flex items-center gap-2 bg-[#FFDE00]/15 border border-[#FFDE00]/30 text-[#FFDE00] px-3 py-1 rounded-full text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              30% CUT ON ONLINE PAID AMOUNT
            </div>

            <h2 className="text-2xl sm:text-3xl lg:text-5xl font-black tracking-tight leading-tight">
              Share Jacket &amp; Sneaker Links.{" "}
              <span className="text-[#FFDE00]">
                Track Live Sales
              </span>{" "}
              &amp; Earn 30%.
            </h2>

            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
              Customer aapke link se jitna <strong className="text-white">online payment</strong> karega uspar turant <strong className="text-[#FFDE00]">30% commission</strong> milega: <strong className="text-white">COD ₹108 advance par ₹32</strong> aur <strong className="text-white">Full Online Pay par poore amount ka 30%</strong>! Sirf <strong className="text-[#FFDE00]">₹200</strong> se direct UPI withdrawal.
            </p>

            <div className="hidden sm:grid grid-cols-3 gap-3">
              <div className="bg-white/[0.05] border border-white/10 rounded-2xl p-4">
                <div className="w-8 h-8 rounded-lg bg-[#FFDE00]/20 text-[#FFDE00] flex items-center justify-center mb-2.5">
                  <IndianRupee className="w-4 h-4" />
                </div>
                <p className="text-lg font-extrabold">30% Cut</p>
                <p className="text-xs text-slate-400 mt-0.5">₹32 on ₹108 COD • Full on Online</p>
              </div>
              <div className="bg-white/[0.05] border border-white/10 rounded-2xl p-4">
                <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-300 flex items-center justify-center mb-2.5">
                  <Link2 className="w-4 h-4" />
                </div>
                <p className="text-lg font-extrabold">Auto Code</p>
                <p className="text-xs text-slate-400 mt-0.5">Instant unique tracking</p>
              </div>
              <div className="bg-white/[0.05] border border-white/10 rounded-2xl p-4">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center mb-2.5">
                  <Wallet className="w-4 h-4" />
                </div>
                <p className="text-lg font-extrabold">Min ₹200</p>
                <p className="text-xs text-slate-400 mt-0.5">Fast UPI withdrawal</p>
              </div>
            </div>

            <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-4 space-y-2.5">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#FFDE00] flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5" /> Kaise Kaam Karta Hai?
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="bg-white/[0.04] rounded-xl p-3 border border-white/5">
                  <span className="font-black text-[#FFDE00]">1. Sign Up</span>
                  <p className="text-slate-300 mt-1">Name, Telegram aur Email se 10 sec mein join karein.</p>
                </div>
                <div className="bg-white/[0.04] rounded-xl p-3 border border-white/5">
                  <span className="font-black text-amber-300">2. Share Links</span>
                  <p className="text-slate-300 mt-1">Jackets, hoodies, sneakers ka tracking link share karein.</p>
                </div>
                <div className="bg-white/[0.04] rounded-xl p-3 border border-white/5">
                  <span className="font-black text-emerald-300">3. UPI Payout</span>
                  <p className="text-slate-300 mt-1">Har online payment par 30% cut — ₹200 par UPI withdraw.</p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-400">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                7-day cookie + server tracking
              </span>
              <span className="hidden sm:inline">•</span>
              <span>Scannable QR &amp; live sales chart</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
