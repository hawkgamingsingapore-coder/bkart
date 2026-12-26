"use client";

import React, { useState } from "react";

interface SaleStickerProps {
  className?: string;
  variant?: "sale" | "hot-deal";
}

const GIPHY_SALE_URL = "https://media.giphy.com/media/O98tTVjKZw9gY72aTL/giphy.gif";

export default function SaleSticker({
  className = "h-12 w-auto",
  variant = "sale",
}: SaleStickerProps) {
  const fallbackSrc =
    variant === "hot-deal"
      ? "/stickers/hot-deal.svg"
      : "/stickers/sale-sticker.svg";

  const [src, setSrc] = useState(
    variant === "sale" ? GIPHY_SALE_URL : fallbackSrc
  );

  return (
    <img
      src={src}
      alt={variant === "sale" ? "Weekly Sale Sticker" : "Hot Deal Sticker"}
      className={className}
      onError={() => {
        if (src !== fallbackSrc) {
          setSrc(fallbackSrc);
        }
      }}
    />
  );
}
