import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  outputFileTracingIncludes: {
    "/product/[slug]/opengraph-image": [
      "./node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-*-normal.woff",
    ],
  },
  async rewrites() {
    const defaultBackend =
      process.env.NODE_ENV === "production"
        ? "https://bkart.onrender.com"
        : "http://127.0.0.1:5000";
    const backendUrl = process.env.BACKEND_INTERNAL_URL || defaultBackend;
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: "/uploads/:path*",
        destination: `${backendUrl}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
