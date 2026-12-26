import Link from "next/link";

export default function Footer() {
  return (
    <footer className="mt-10 bg-white border-t-4 border-bkart-yellow text-bkart-ink">
      {/* Animated Trusted Badges Strip */}
      <div className="bg-yellow-50/70 border-b border-yellow-200">
        <div className="mx-auto grid max-w-[1380px] grid-cols-1 gap-3.5 px-4 py-5 sm:grid-cols-3 sm:gap-5 sm:px-6">
          <div className="flex items-center gap-3 rounded-lg bg-white/80 p-2.5 border border-yellow-200/70 transition-transform duration-200 hover:-translate-y-0.5">
            <img
              src="/stickers/fast-delivery.svg"
              alt="Fast Dispatch"
              className="h-11 w-16 sm:h-12 sm:w-20 object-contain shrink-0"
            />
            <div>
              <p className="text-sm font-bold text-bkart-ink">Fast Dispatch</p>
              <p className="text-xs text-gray-600">
                Free delivery across India on all orders
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-lg bg-white/80 p-2.5 border border-yellow-200/70 transition-transform duration-200 hover:-translate-y-0.5">
            <img
              src="/stickers/trusted-quality.svg"
              alt="100% Trusted Store"
              className="sticker-pulse h-11 w-11 sm:h-12 sm:w-12 object-contain shrink-0"
            />
            <div>
              <p className="text-sm font-bold text-bkart-ink">
                100% Trusted Store
              </p>
              <p className="text-xs text-gray-600">
                Verified &amp; quality-checked products only
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-lg bg-white/80 p-2.5 border border-yellow-200/70 transition-transform duration-200 hover:-translate-y-0.5">
            <img
              src="/stickers/easy-support.svg"
              alt="Buyer Protection"
              className="h-11 w-11 sm:h-12 sm:w-12 object-contain shrink-0"
            />
            <div>
              <p className="text-sm font-bold text-bkart-ink">
                Buyer Protection
              </p>
              <p className="text-xs text-gray-600">
                Safe shopping &amp; quick support guarantee
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Footer */}
      <div className="mx-auto flex max-w-[1380px] flex-col items-center justify-between gap-3 px-4 py-5 text-xs text-gray-600 sm:flex-row sm:px-6">
        <div className="flex items-center gap-2">
          <span className="rounded bg-bkart-yellow px-2 py-0.5 font-black text-bkart-ink">
            B Kart
          </span>
          <span>© {new Date().getFullYear()} B Kart Store. All rights reserved.</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-5 font-medium">
          <Link href="/" className="hover:text-bkart-ink">
            Home
          </Link>
          <Link href="/cart" className="hover:text-bkart-ink">
            Cart
          </Link>
          <Link href="/orders" className="hover:text-bkart-ink">
            Track Orders
          </Link>
          <Link href="/privacy-policy" className="hover:text-bkart-ink">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-bkart-ink">
            Terms
          </Link>
          <Link href="/refund-policy" className="hover:text-bkart-ink">
            Refund &amp; Shipping
          </Link>
          <Link href="/contact" className="hover:text-bkart-ink">
            Contact Us
          </Link>
          <Link href="/partner" className="font-bold text-amber-700 hover:text-bkart-ink">
            Partner Program (30%)
          </Link>
        </div>
      </div>
    </footer>
  );
}
