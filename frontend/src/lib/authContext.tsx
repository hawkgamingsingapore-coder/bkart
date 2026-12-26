"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { onAuthStateChanged, signOut, User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { fetchSavedAddress } from "@/lib/api";
import {
  clearSessionSavedAddress,
  readLocalSavedAddressWithMeta,
  writeLocalSavedAddress,
} from "@/lib/addressCache";
import LoginModal from "@/components/LoginModal";

interface AuthContextValue {
  user: User | null;
  authLoading: boolean;
  loginModalOpen: boolean;
  loginReason: string | null;
  openLoginModal: (options?: {
    reason?: string;
    onSuccess?: () => void;
  }) => void;
  closeLoginModal: () => void;
  getIdToken: () => Promise<string | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginReason, setLoginReason] = useState<string | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);

      if (nextUser) {
        const local = readLocalSavedAddressWithMeta(nextUser.uid);
        const isStale = !local.address || Date.now() - local.updatedAt > 5 * 60_000;
        if (isStale) {
          void nextUser
            .getIdToken()
            .then((token) => (token ? fetchSavedAddress(token) : null))
            .then((res) => {
              if (res?.savedAddress) {
                writeLocalSavedAddress(res.savedAddress, nextUser.uid);
              }
            })
            .catch(() => {});
        }
      }

      if (nextUser && pendingActionRef.current) {
        const action = pendingActionRef.current;
        pendingActionRef.current = null;
        setLoginModalOpen(false);
        setLoginReason(null);
        setTimeout(() => action(), 60);
      }
    });
    return () => unsub();
  }, []);

  const openLoginModal = useCallback(
    (options?: { reason?: string; onSuccess?: () => void }) => {
      pendingActionRef.current = options?.onSuccess ?? null;
      setLoginReason(options?.reason ?? null);
      setLoginModalOpen(true);
    },
    []
  );

  const closeLoginModal = useCallback(() => {
    pendingActionRef.current = null;
    setLoginModalOpen(false);
    setLoginReason(null);
  }, []);

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) return null;
    return await auth.currentUser.getIdToken();
  }, []);

  const logout = useCallback(async () => {
    clearSessionSavedAddress();
    await signOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authLoading,
        loginModalOpen,
        loginReason,
        openLoginModal,
        closeLoginModal,
        getIdToken,
        logout,
      }}
    >
      {children}
      <LoginModal />
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
