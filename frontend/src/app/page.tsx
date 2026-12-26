import React, { Suspense } from "react";
import HomeClient from "@/components/HomeClient";
import { Category, ProductsResponse } from "@/types";

export const revalidate = 60;

async function fetchInitialStoreData(): Promise<{
  catalog: ProductsResponse | null;
  categories: Category[] | null;
}> {
  const defaultBackend =
    process.env.NODE_ENV === "production"
      ? "https://bkart.onrender.com"
      : "http://127.0.0.1:5000";
  const backendUrl =
    process.env.BACKEND_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    defaultBackend;

  try {
    const [prodRes, catRes] = await Promise.all([
      fetch(`${backendUrl}/api/products?sort=newest`, {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(4500),
      }).catch(() => null),
      fetch(`${backendUrl}/api/categories`, {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(4500),
      }).catch(() => null),
    ]);

    const catalog =
      prodRes && prodRes.ok
        ? ((await prodRes.json().catch(() => null)) as ProductsResponse | null)
        : null;
    const catJson =
      catRes && catRes.ok
        ? ((await catRes.json().catch(() => null)) as { categories?: Category[] } | null)
        : null;

    return {
      catalog,
      categories: catJson?.categories ?? null,
    };
  } catch {
    return { catalog: null, categories: null };
  }
}

export default async function HomePage() {
  const { catalog, categories } = await fetchInitialStoreData();

  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-8 text-center text-sm text-gray-500">
          Loading B Kart...
        </div>
      }
    >
      <HomeClient initialCatalog={catalog} initialCategories={categories} />
    </Suspense>
  );
}
