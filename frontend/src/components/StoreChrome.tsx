"use client";

import React from "react";
import { usePathname } from "next/navigation";
import SplashScreen from "@/components/SplashScreen";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import HomeExitGuard from "@/components/HomeExitGuard";

export default function StoreChrome({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "";
  const isPartnerPortal =
    pathname.startsWith("/partner") || pathname.startsWith("/affiliate");

  if (isPartnerPortal) {
    return <main className="flex-1 min-h-screen">{children}</main>;
  }

  return (
    <>
      <SplashScreen />
      <HomeExitGuard />
      <Navbar />
      <main className="flex-1">{children}</main>
      <Footer />
    </>
  );
}
