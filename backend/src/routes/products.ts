import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Router, Request, Response } from "express";
import {
  addProductReview,
  createProduct,
  deleteProduct,
  expireEndedWeeklySales,
  findDeliveredOrderForUser,
  findEligibleDeliveredOrder,
  getProductByIdOrSlug,
  listAllProducts,
  listAllReviews,
  listProductReviews,
  updateProduct,
} from "../services/dataStore";
import {
  requireAdminKey,
  resolveAuthenticatedUser,
} from "../middleware/auth";
import {
  catalogReadRateLimit,
  isAllowedCorsOrigin,
  mediaUploadRateLimit,
  reviewCheckRateLimit,
} from "../middleware/security";
import { computeProductSaleState, isSaleExpired } from "../services/saleAutomation";
import {
  buildSmartProductRecommendations,
  filterAndRankSearch,
  interleaveProductsForVariety,
} from "../services/smartSearchAndRecommend";

const router = Router();

function buildRatingStatsMap(
  reviews: { productId: string; rating: number }[]
): Map<string, { averageRating: number; totalReviews: number }> {
  const agg = new Map<string, { sum: number; count: number }>();
  for (const r of reviews) {
    if (!r?.productId) continue;
    const prev = agg.get(r.productId) ?? { sum: 0, count: 0 };
    prev.sum += Number(r.rating) || 5;
    prev.count += 1;
    agg.set(r.productId, prev);
  }
  const out = new Map<string, { averageRating: number; totalReviews: number }>();
  for (const [pid, { sum, count }] of agg.entries()) {
    out.set(pid, {
      averageRating: Number((sum / count).toFixed(1)),
      totalReviews: count,
    });
  }
  return out;
}

router.get("/", catalogReadRateLimit, async (req: Request, res: Response) => {
  try {
    let [rawProducts, allReviews] = await Promise.all([
      listAllProducts(),
      listAllReviews().catch(() => []),
    ]);
    const nowMs = Date.now();
    if (rawProducts.some((p) => isSaleExpired(p, nowMs))) {
      await expireEndedWeeklySales();
      rawProducts = await listAllProducts();
    }
    const ratingMap = buildRatingStatsMap(allReviews);
    const search = String(req.query.search ?? "").trim().toLowerCase();
    const category = String(req.query.category ?? "").trim().toLowerCase();
    const subCategory = String(req.query.subCategory ?? "").trim().toLowerCase();
    const sort = String(req.query.sort ?? "newest");
    const pageRaw = Number(req.query.page ?? 0);
    const limitRaw = Number(req.query.limit ?? 0);
    const slim = String(req.query.slim ?? "") === "1";

    let enriched = rawProducts.map((p) => {
      const stats = ratingMap.get(p.id);
      return {
        ...computeProductSaleState(p, nowMs),
        averageRating: stats?.averageRating ?? 0,
        totalReviews: stats?.totalReviews ?? 0,
      };
    });

    if (search) {
      enriched = filterAndRankSearch(enriched, search);
    }

    if (sort === "price_asc") {
      enriched.sort((a, b) => a.effectivePrice - b.effectivePrice);
    } else if (sort === "price_desc") {
      enriched.sort((a, b) => b.effectivePrice - a.effectivePrice);
    } else if (sort === "discount") {
      enriched.sort((a, b) => b.totalDiscountPercent - a.totalDiscountPercent);
    }

    const weeklySale = enriched
      .filter((p) => p.isSaleActive)
      .sort((a, b) => {
        const as =
          typeof a.saleOrder === "number" && a.saleOrder > 0
            ? a.saleOrder
            : typeof a.sortOrder === "number" && a.sortOrder > 0
              ? a.sortOrder
              : Number.MAX_SAFE_INTEGER;
        const bs =
          typeof b.saleOrder === "number" && b.saleOrder > 0
            ? b.saleOrder
            : typeof b.sortOrder === "number" && b.sortOrder > 0
              ? b.sortOrder
              : Number.MAX_SAFE_INTEGER;
        if (as !== bs) return as - bs;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
    let allProducts = enriched;

    if (category && category !== "all") {
      allProducts = allProducts.filter(
        (p) => (p.category || "").toLowerCase() === category
      );
    }
    if (subCategory && subCategory !== "all") {
      allProducts = allProducts.filter(
        (p) => (p.subCategory || "").toLowerCase() === subCategory
      );
    } else if (!search && (!sort || sort === "newest")) {
      allProducts = interleaveProductsForVariety(
        allProducts,
        category && category !== "all" ? category : "all"
      );
    }

    const filteredCount = allProducts.length;
    const hasPagination = Number.isFinite(limitRaw) && limitRaw > 0;
    const limit = hasPagination ? Math.min(200, Math.max(1, Math.round(limitRaw))) : filteredCount;
    const totalPages = hasPagination ? Math.max(1, Math.ceil(filteredCount / limit)) : 1;
    const page = hasPagination
      ? Math.min(totalPages, Math.max(1, Number.isFinite(pageRaw) && pageRaw > 0 ? Math.round(pageRaw) : 1))
      : 1;

    const slicedProducts = hasPagination
      ? allProducts.slice((page - 1) * limit, page * limit)
      : allProducts;

    const formatListProduct = (p: (typeof slicedProducts)[number]) =>
      slim
        ? {
            ...p,
            description: p.description.slice(0, 180),
          }
        : p;

    res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
    res.json({
      weeklySale: slim ? weeklySale.map(formatListProduct) : weeklySale,
      allProducts: slim ? slicedProducts.map(formatListProduct) : slicedProducts,
      totalCount: enriched.length,
      filteredCount,
      ...(hasPagination
        ? {
            page,
            limit,
            totalPages,
            hasMore: page < totalPages,
          }
        : {}),
      serverTime: new Date(nowMs).toISOString(),
    });
  } catch (error) {
    console.error("[Products GET /]", error);
    res.status(500).json({ error: "Failed to load products" });
  }
});

router.get("/:idOrSlug", catalogReadRateLimit, async (req: Request, res: Response) => {
  try {
    const idOrSlug = String(req.params.idOrSlug);
    const nowMs = Date.now();
    let [all, product] = await Promise.all([
      listAllProducts(),
      getProductByIdOrSlug(idOrSlug),
    ]);
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }

    if (isSaleExpired(product, nowMs)) {
      await expireEndedWeeklySales();
      [all, product] = await Promise.all([
        listAllProducts(),
        getProductByIdOrSlug(idOrSlug),
      ]);
      if (!product) {
        res.status(404).json({ error: "Product not found" });
        return;
      }
    }

    const [reviews, allReviews] = await Promise.all([
      listProductReviews(product.id),
      listAllReviews().catch(() => []),
    ]);
    const ratingMap = buildRatingStatsMap(allReviews);
    const withRating = (p: (typeof all)[number]) => {
      const st = ratingMap.get(p.id);
      return {
        ...computeProductSaleState(p, nowMs),
        averageRating: st?.averageRating ?? 0,
        totalReviews: st?.totalReviews ?? 0,
      };
    };

    const enrichedAll = all.map(withRating);
    const enrichedCurrent = withRating(product);
    const smart = buildSmartProductRecommendations(enrichedCurrent, enrichedAll);
    const related = smart.related;
    let exploreMore = smart.exploreMore;

    if (exploreMore.length === 0) {
      // Fallback round-robin cross-category picks when catalog lacks category audience cues
      const usedIds = new Set<string>([product.id, ...related.map((p) => p.id)]);
      const buckets = new Map<string, typeof enrichedAll>();
      for (const p of enrichedAll) {
        if (usedIds.has(p.id)) continue;
        const catKey = (p.category || "other").trim().toLowerCase();
        const list = buckets.get(catKey) ?? [];
        list.push(p);
        buckets.set(catKey, list);
      }
      const bucketQueues = Array.from(buckets.values());
      let round = 0;
      while (exploreMore.length < 12) {
        let addedInRound = false;
        for (const q of bucketQueues) {
          if (round < q.length && exploreMore.length < 12) {
            exploreMore.push(q[round]);
            addedInRound = true;
          }
        }
        if (!addedInRound) break;
        round++;
      }
    }

    const totalReviews = reviews.length;
    const averageRating =
      totalReviews > 0
        ? Number(
            (
              reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews
            ).toFixed(1)
          )
        : 0;

    res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
    res.json({
      product: computeProductSaleState(product, nowMs),
      related,
      exploreMore,
      reviews,
      ratingSummary: {
        averageRating,
        totalReviews,
      },
    });
  } catch (error) {
    console.error("[Products GET /:idOrSlug]", error);
    res.status(500).json({ error: "Failed to load product" });
  }
});

function hasValidMediaSignature(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === "image/jpeg" || mime === "image/jpg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/gif") {
    const hdr = buf.subarray(0, 6).toString("ascii");
    return hdr === "GIF87a" || hdr === "GIF89a";
  }
  if (mime === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mime === "video/webm") {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (mime === "video/mp4" || mime === "video/quicktime") {
    return buf.subarray(4, 8).toString("ascii") === "ftyp";
  }
  return false;
}

router.post("/upload-review-media", mediaUploadRateLimit, async (req: Request, res: Response) => {
  try {
    const reqOrigin = req.header("origin");
    if (reqOrigin && !isAllowedCorsOrigin(reqOrigin)) {
      res.status(403).json({ error: "Origin not permitted for upload." });
      return;
    }

    const dataUrl = String(req.body?.dataUrl ?? "");
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif)|video\/(?:mp4|webm|quicktime));base64,(.+)$/i.exec(
      dataUrl
    );
    if (!match) {
      res.status(400).json({
        error: "Only PNG, JPG, WEBP, GIF images or MP4/WEBM/MOV videos are supported.",
      });
      return;
    }

    const mime = match[1].toLowerCase();
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: "Media file must be 5MB or smaller." });
      return;
    }
    if (!hasValidMediaSignature(buffer, mime)) {
      res.status(400).json({ error: "Invalid or corrupted media file header." });
      return;
    }

    const extMap: Record<string, string> = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/jpg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
      "video/mp4": "mp4",
      "video/webm": "webm",
      "video/quicktime": "mov",
    };
    const ext = extMap[mime] || "bin";
    const fileName = `rev_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.${ext}`;
    const dir = path.resolve(process.cwd(), "uploads", "reviews");
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(path.join(dir, fileName), buffer);

    res.status(201).json({
      url: `/uploads/reviews/${fileName}`,
      mediaType: mime.startsWith("video/") ? "video" : "image",
    });
  } catch (error) {
    console.error("[Products POST /upload-review-media]", error);
    res.status(500).json({ error: "Failed to upload review media." });
  }
});

router.get("/:idOrSlug/review-eligibility", reviewCheckRateLimit, async (req: Request, res: Response) => {
  try {
    const product = await getProductByIdOrSlug(String(req.params.idOrSlug));
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }

    const user = await resolveAuthenticatedUser(req);
    if (user) {
      const deliveredOrder = await findDeliveredOrderForUser(product.id, user);
      if (deliveredOrder) {
        res.json({
          eligible: true,
          buyerName:
            deliveredOrder.address.fullName || user.displayName || "Verified Buyer",
          orderNumber: deliveredOrder.orderNumber,
        });
        return;
      }
    }

    const query = String(req.query.query ?? "").trim();
    if (query) {
      const check = await findEligibleDeliveredOrder(product.id, query);
      res.json({
        eligible: check.eligible,
        reason: check.reason,
        buyerName: check.order?.address.fullName,
        orderNumber: check.order?.orderNumber,
      });
      return;
    }

    res.json({ eligible: false });
  } catch (error) {
    console.error("[Products GET /:idOrSlug/review-eligibility]", error);
    res.status(500).json({ error: "Failed to check review eligibility" });
  }
});

router.post("/:idOrSlug/reviews", reviewCheckRateLimit, async (req: Request, res: Response) => {
  try {
    const product = await getProductByIdOrSlug(String(req.params.idOrSlug));
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }

    let matchedOrder = null;
    let fallbackAuthor = "Verified Buyer";

    const user = await resolveAuthenticatedUser(req);
    if (user) {
      matchedOrder = await findDeliveredOrderForUser(product.id, user);
      fallbackAuthor = user.displayName || "Verified Buyer";
    }

    if (!matchedOrder) {
      const orderQuery = String(req.body?.orderQuery ?? "").trim();
      if (orderQuery) {
        const eligibility = await findEligibleDeliveredOrder(
          product.id,
          orderQuery
        );
        if (eligibility.eligible && eligibility.order) {
          matchedOrder = eligibility.order;
        }
      }
    }

    if (!matchedOrder) {
      res.status(403).json({
        error: "Only buyers whose order has been delivered can write a review.",
      });
      return;
    }

    const author =
      String(req.body?.author ?? "").trim() ||
      matchedOrder.address.fullName ||
      fallbackAuthor;
    const comment = String(req.body?.comment ?? "").trim();
    const rating = Number(req.body?.rating);
    const images = Array.isArray(req.body?.images)
      ? req.body.images.map(String).filter(Boolean).slice(0, 6)
      : [];
    const videos = Array.isArray(req.body?.videos)
      ? req.body.videos.map(String).filter(Boolean).slice(0, 2)
      : [];

    if (!comment || !Number.isFinite(rating) || rating < 1 || rating > 5) {
      res.status(400).json({
        error: "Rating (1-5) and review comment are required.",
      });
      return;
    }

    const review = await addProductReview({
      productId: product.id,
      author,
      rating,
      comment,
      images,
      videos,
      orderNumber: matchedOrder.orderNumber,
    });

    const reviews = await listProductReviews(product.id);
    const totalReviews = reviews.length;
    const averageRating =
      totalReviews > 0
        ? Number(
            (
              reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews
            ).toFixed(1)
          )
        : 0;

    res.status(201).json({
      review,
      reviews,
      ratingSummary: {
        averageRating,
        totalReviews,
      },
    });
  } catch (error) {
    console.error("[Products POST /:idOrSlug/reviews]", error);
    res.status(500).json({ error: "Failed to submit review" });
  }
});

router.post("/", requireAdminKey, async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    if (!body.name || typeof body.price !== "number" || typeof body.mrp !== "number") {
      res.status(400).json({
        error: "Product name, numeric mrp, and numeric price are required.",
      });
      return;
    }

    const created = await createProduct({
      name: String(body.name),
      category: body.category ? String(body.category) : "",
      description: String(body.description ?? ""),
      highlights: Array.isArray(body.highlights) ? body.highlights.map(String) : [],
      sizes: Array.isArray(body.sizes) ? body.sizes.map(String) : [],
      colors: Array.isArray(body.colors) ? body.colors.map(String) : [],
      mrp: Number(body.mrp),
      price: Number(body.price),
      stock: Number(body.stock ?? 25),
      images: Array.isArray(body.images) ? body.images.map(String).filter(Boolean) : [],
      videos: Array.isArray(body.videos) ? body.videos.map(String).filter(Boolean) : [],
      isNew: typeof body.isNew === "boolean" ? body.isNew : Boolean(body.putInWeeklySale),
      sortOrder: body.sortOrder ?? null,
      saleOrder: body.saleOrder ?? null,
      putInWeeklySale: Boolean(body.putInWeeklySale),
      saleDiscountPercent: Number(body.saleDiscountPercent ?? 0),
      saleDurationDays: Number(body.saleDurationDays ?? 7),
    });

    res.status(201).json({
      product: computeProductSaleState(created),
      message: created.isOnSale
        ? "Product added to Weekly Sale (auto-moves to All Products after 7 days)."
        : "Product added to All Products.",
    });
  } catch (error) {
    console.error("[Products POST /]", error);
    res.status(500).json({ error: "Failed to create product" });
  }
});

router.patch("/:id", requireAdminKey, async (req: Request, res: Response) => {
  try {
    const updated = await updateProduct(String(req.params.id), req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.json({ product: computeProductSaleState(updated) });
  } catch (error) {
    console.error("[Products PATCH /:id]", error);
    res.status(500).json({ error: "Failed to update product" });
  }
});

router.delete("/:id", requireAdminKey, async (req: Request, res: Response) => {
  try {
    const deleted = await deleteProduct(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.json({ deleted: true });
  } catch (error) {
    console.error("[Products DELETE /:id]", error);
    res.status(500).json({ error: "Failed to delete product" });
  }
});

router.post("/run-sale-cleanup", requireAdminKey, async (_req: Request, res: Response) => {
  try {
    const result = await expireEndedWeeklySales();
    res.json(result);
  } catch (error) {
    console.error("[Products POST /run-sale-cleanup]", error);
    res.status(500).json({ error: "Sale cleanup failed" });
  }
});

export default router;
