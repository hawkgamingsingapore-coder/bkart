import { Router, Request, Response } from "express";
import {
  createCategory,
  deleteCategory,
  listAllProducts,
  listCategories,
} from "../services/dataStore";
import { requireAdminKey } from "../middleware/auth";
import { catalogReadRateLimit } from "../middleware/security";

const router = Router();

router.get("/", catalogReadRateLimit, async (_req: Request, res: Response) => {
  try {
    const [categories, products] = await Promise.all([
      listCategories(),
      listAllProducts(),
    ]);

    const counts = new Map<string, number>();
    const subCounts = new Map<string, number>();
    for (const p of products) {
      const cat = (p.category || "").trim().toLowerCase();
      if (cat) {
        counts.set(cat, (counts.get(cat) ?? 0) + 1);
        const sub = (p.subCategory || "").trim().toLowerCase();
        if (sub) {
          const sk = `${cat}::${sub}`;
          subCounts.set(sk, (subCounts.get(sk) ?? 0) + 1);
        }
      }
    }

    const enriched = categories.map((c) => {
      const catSlug = c.slug.toLowerCase();
      return {
        ...c,
        productCount: counts.get(catSlug) ?? 0,
        ...(Array.isArray(c.subCategories)
          ? {
              subCategories: c.subCategories.map((sc) => ({
                ...sc,
                count: subCounts.get(`${catSlug}::${sc.slug.toLowerCase()}`) ?? sc.count ?? 0,
              })),
            }
          : {}),
      };
    });

    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    res.json({ categories: enriched });
  } catch (error) {
    console.error("[Categories GET /]", error);
    res.status(500).json({ error: "Failed to load categories" });
  }
});

router.post("/", requireAdminKey, async (req: Request, res: Response) => {
  try {
    const name = String(req.body?.name ?? "").trim();
    const sortOrder = Number(req.body?.sortOrder ?? 10);
    if (!name) {
      res.status(400).json({ error: "Category name is required." });
      return;
    }

    const category = await createCategory({ name, sortOrder });
    res.status(201).json({ category });
  } catch (error) {
    console.error("[Categories POST /]", error);
    res.status(500).json({ error: "Failed to create category" });
  }
});

router.delete("/:id", requireAdminKey, async (req: Request, res: Response) => {
  try {
    const deleted = await deleteCategory(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: "Category not found" });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    console.error("[Categories DELETE /:id]", error);
    res.status(500).json({ error: "Failed to delete category" });
  }
});

export default router;
