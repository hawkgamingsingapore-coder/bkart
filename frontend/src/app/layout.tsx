import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/authContext";
import { CartProvider } from "@/lib/cartContext";
import StoreChrome from "@/components/StoreChrome";
import ScrollToTop from "@/components/ScrollToTop";
import MetaPixel from "@/components/MetaPixel";
import VisitorTracker from "@/components/VisitorTracker";
import ReferralTracker from "@/components/ReferralTracker";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL || "https://bkart.shop"
  ),
  title: "B Kart — Korean Jackets & Streetwear Store",
  description:
    "Shop curated Korean jackets, hoodies, oversized tees, and streetwear drops on B Kart. Free delivery and fast checkout.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col bg-bkart-canvas text-bkart-ink">
        <MetaPixel />
        <VisitorTracker />
        <ReferralTracker />
        <AuthProvider>
          <CartProvider>
            <ScrollToTop />
            <StoreChrome>{children}</StoreChrome>
          </CartProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
