import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { initFirebase, rtdbPut } from "../src/config/firebase";
import { invalidateCatalogCache } from "../src/services/dataStore";
import { Category, Product, ProductReview } from "../src/types";

/**
 * Syncs a prepared catalog JSON (categories, products, and reviews) into Firebase RTDB + Firestore.
 * Usage: npx tsx scripts/sync_catalog_to_firebase.ts [--catalog data/ready-catalog.json]
 */
async function main() {
  const args = process.argv.slice(2);
  const catalogIdx = args.indexOf("--catalog");
  const catalogRel =
    catalogIdx >= 0 && args[catalogIdx + 1]
      ? args[catalogIdx + 1]
      : "data/ready-catalog.json";
  const catalogPath = path.resolve(process.cwd(), catalogRel);

  if (!fs.existsSync(catalogPath)) {
    console.error(`Catalog file not found: ${catalogPath}`);
    process.exit(1);
  }

  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf-8")) as {
    categories?: Category[];
    products?: Product[];
    reviews?: ProductReview[];
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (!rtdbEnabled) {
    throw new Error("Firebase RTDB is not configured in backend/.env");
  }

  const categories = catalog.categories ?? [];
  if (categories.length > 0) {
    const catMap: Record<string, Category> = {};
    for (const c of categories) {
      catMap[c.id] = c;
    }
    await rtdbPut("bkart/categories", catMap);
    console.log(`Synced ${categories.length} categories to RTDB.`);
  }

  const products = catalog.products ?? [];
  let prodCount = 0;
  for (const prod of products) {
    await rtdbPut(`bkart/products/${prod.id}`, prod);
    prodCount++;
  }
  console.log(`Synced ${prodCount} products to RTDB.`);

  const reviews = catalog.reviews ?? [];
  if (reviews.length > 0 && enabled && db) {
    for (let i = 0; i < reviews.length; i += 400) {
      const batch = db.batch();
      for (const rev of reviews.slice(i, i + 400)) {
        batch.set(db.collection("reviews").doc(rev.id), rev);
      }
      await batch.commit();
    }
    console.log(`Synced ${reviews.length} reviews to Firestore.`);
  }

  invalidateCatalogCache();
  console.log("Catalog sync completed cleanly.");
  process.exit(0);
}

main().catch((err) => {
  console.error("[sync_catalog_to_firebase]", err);
  process.exit(1);
});
