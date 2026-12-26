import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        bkart: {
          yellow: "#FFE500",
          gold: "#FFC200",
          amber: "#FF9F00",
          canvas: "#F1F3F6",
          ink: "#111827",
          muted: "#6B7280",
          green: "#388E3C",
          red: "#E11D48",
        },
      },
      boxShadow: {
        card: "0 1px 4px rgba(17, 24, 39, 0.08)",
        cardHover: "0 6px 20px rgba(17, 24, 39, 0.12)",
      },
    },
  },
  plugins: [],
};

export default config;
