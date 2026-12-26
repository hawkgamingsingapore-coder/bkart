"use client";

import React, { useState } from "react";
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from "firebase/auth";
import { Lock, Mail, ShieldCheck, User as UserIcon, X } from "lucide-react";
import { auth, googleProvider } from "@/lib/firebase";
import { useAuth } from "@/lib/authContext";

function friendlyAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || "";
  if (code.includes("popup-closed-by-user")) {
    return "Google sign-in popup band ho gaya. Dobara try karein.";
  }
  if (code.includes("unauthorized-domain")) {
    return "Firebase Console -> Authentication -> Authorized domains me is site ka domain add karein.";
  }
  if (code.includes("invalid-credential") || code.includes("wrong-password")) {
    return "Email ya password galat hai.";
  }
  if (code.includes("user-not-found")) {
    return "Is email se koi account nahi mila. Create Account try karein.";
  }
  if (code.includes("email-already-in-use")) {
    return "Yeh email already registered hai. Sign In karein.";
  }
  if (code.includes("weak-password")) {
    return "Password kam se kam 6 characters ka rakhein.";
  }
  return err instanceof Error ? err.message : "Login failed. Please try again.";
}

export default function LoginModal() {
  const { loginModalOpen, loginReason, closeLoginModal } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!loginModalOpen) return null;

  const handleGoogleLogin = async () => {
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      closeLoginModal();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);

    try {
      if (mode === "signup") {
        const cred = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        if (fullName.trim()) {
          await updateProfile(cred.user, { displayName: fullName.trim() });
        }
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      closeLoginModal();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setError("Password reset ke liye pehle apna email likhein.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setInfo("Password reset link aapke email par bhej diya gaya hai.");
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
      <div className="relative w-full max-w-md max-h-[92vh] overflow-y-auto rounded-xl bg-white border border-gray-200 shadow-2xl">
        {/* Premium Yellow B Kart Modal Header */}
        <div className="flex items-center justify-between bg-[#FFDE00] px-5 py-3.5 border-b border-bkart-gold">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-24 overflow-hidden rounded flex items-center justify-center">
              <img
                src="/bkart-logo.jpg"
                alt="B Kart"
                className="w-full scale-[1.14] object-cover object-center"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={closeLoginModal}
            aria-label="Close login popup"
            className="rounded-full bg-black/10 p-1.5 text-bkart-ink hover:bg-black/20 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          <div className="text-center space-y-1">
            <h2 className="text-lg font-black text-bkart-ink">
              {mode === "signin"
                ? "Welcome to B Kart"
                : "Create B Kart Account"}
            </h2>
            <p className="text-xs text-gray-500">
              {loginReason ||
                "Login karein — aapka cart aur delivery address hamesha save rahega"}
            </p>
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}
          {info && (
            <div className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-xs font-semibold text-bkart-green">
              {info}
            </div>
          )}

          {/* Fast 1-Tap Google Sign-In */}
          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleLogin}
            className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 active:scale-[0.99] px-4 py-3 text-sm font-bold text-gray-800 shadow-sm transition-all"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-gray-200" />
            <span className="text-[11px] font-bold uppercase text-gray-400">
              or with Email
            </span>
            <div className="h-px flex-1 bg-gray-200" />
          </div>

          <div className="grid grid-cols-2 rounded-lg bg-gray-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setError(null);
              }}
              className={`rounded-md py-1.5 transition-all ${
                mode === "signin"
                  ? "bg-white text-bkart-ink shadow-sm"
                  : "text-gray-500"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
              }}
              className={`rounded-md py-1.5 transition-all ${
                mode === "signup"
                  ? "bg-white text-bkart-ink shadow-sm"
                  : "text-gray-500"
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleEmailAuth} className="space-y-3">
            {mode === "signup" && (
              <div className="relative">
                <UserIcon className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full rounded-lg border border-gray-300 pl-9 pr-3 py-2 text-sm focus:border-bkart-ink focus:outline-none"
                />
              </div>
            )}

            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-lg border border-gray-300 pl-9 pr-3 py-2 text-sm focus:border-bkart-ink focus:outline-none"
              />
            </div>

            <div className="relative">
              <Lock className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <input
                required
                type="password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="w-full rounded-lg border border-gray-300 pl-9 pr-3 py-2 text-sm focus:border-bkart-ink focus:outline-none"
              />
            </div>

            {mode === "signin" && (
              <div className="text-right">
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  className="text-[11px] font-bold text-gray-600 hover:text-bkart-ink underline"
                >
                  Forgot password?
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#FFDE00] hover:bg-bkart-gold active:scale-[0.99] disabled:opacity-60 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm transition-all"
            >
              {loading
                ? "Please wait..."
                : mode === "signin"
                  ? "Sign In"
                  : "Create Account"}
            </button>
          </form>

          <div className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-gray-500">
            <ShieldCheck className="h-3.5 w-3.5 text-bkart-green" />
            <span>100% Safe &amp; Secure Login</span>
          </div>
        </div>
      </div>
    </div>
  );
}
