export type Audience = "men" | "women" | "couples" | "unisex";

export interface SearchableProduct {
  id: string;
  name: string;
  slug?: string;
  category?: string;
  subCategory?: string;
  sku?: string;
  description: string;
  highlights?: string[];
  price: number;
  effectivePrice: number;
  mrp: number;
  totalDiscountPercent: number;
  isSaleActive?: boolean;
  stock?: number;
  averageRating?: number;
  totalReviews?: number;
}

const STOP_WORDS = new Set([
  "for",
  "the",
  "and",
  "with",
  "ka",
  "ke",
  "ki",
  "ko",
  "me",
  "in",
  "on",
  "of",
  "to",
  "rs",
  "rupees",
  "inr",
  "price",
  "product",
  "products",
  "item",
  "items",
  "toy",
  "toys",
  "wala",
  "wali",
  "wale",
  "se",
  "best",
  "good",
  "nice",
  "new",
  "chahiye",
  "chaiye",
  "show",
  "find",
]);

const MEN_KEYWORDS = new Set([
  "boy",
  "boys",
  "ladka",
  "ladke",
  "mard",
  "male",
  "man",
  "men",
  "mens",
  "gentleman",
  "gents",
  "husband",
  "boyfriend",
  "bf",
  "him",
  "his",
  "bro",
  "guy",
  "guys",
  "lingam",
  "penis",
  "cock",
  "prostate",
  "masturbator",
  "sleeve",
  "sleeves",
  "chastity",
  "doll",
  "dolls",
  "delay",
]);

const WOMEN_KEYWORDS = new Set([
  "girl",
  "girls",
  "ladki",
  "ladkiyan",
  "aurat",
  "female",
  "woman",
  "women",
  "womens",
  "lady",
  "ladies",
  "wife",
  "girlfriend",
  "gf",
  "her",
  "she",
  "vagina",
  "clit",
  "clitoris",
  "breast",
  "boob",
  "boobs",
  "nipple",
  "kegel",
  "yoni",
  "gspot",
  "g-spot",
]);

const COUPLES_KEYWORDS = new Set([
  "couple",
  "couples",
  "partner",
  "partners",
  "both",
  "bedroom",
  "anniversary",
  "fantasy",
  "bdsm",
  "bondage",
  "roleplay",
  "game",
  "games",
]);

const SYNONYM_MAP: Record<string, string[]> = {
  boy: ["men", "male", "mens-wellness", "masturbator", "penis", "sleeve", "doll"],
  boys: ["men", "male", "mens-wellness", "masturbator", "penis", "sleeve", "doll"],
  ladka: ["men", "male", "mens-wellness", "masturbator", "sleeve"],
  man: ["men", "male", "mens-wellness", "masturbator", "penis", "sleeve", "prostate"],
  men: ["men", "male", "mens-wellness", "masturbator", "penis", "sleeve", "prostate"],
  male: ["men", "mens-wellness", "masturbator", "penis", "sleeve", "prostate"],
  husband: ["men", "male", "couples", "ring", "delay", "sleeve"],
  girl: ["women", "female", "womens-care", "vibrator", "massager", "dildo", "clitoris"],
  girls: ["women", "female", "womens-care", "vibrator", "massager", "dildo", "clitoris"],
  ladki: ["women", "female", "womens-care", "vibrator", "massager"],
  woman: ["women", "female", "womens-care", "vibrator", "massager", "kegel"],
  women: ["women", "female", "womens-care", "vibrator", "massager", "kegel"],
  female: ["women", "womens-care", "vibrator", "massager", "dildo"],
  wife: ["women", "couples", "vibrator", "massager", "lingerie", "lube"],
  couple: ["couples", "couples-anal-care", "fantasy-bdsm", "harness", "games", "ring"],
  couples: ["couples", "couples-anal-care", "fantasy-bdsm", "harness", "games", "ring"],
  doll: ["sex-dolls", "doll", "realistic", "lifelike", "torso", "silicone"],
  dolls: ["sex-dolls", "doll", "realistic", "lifelike", "torso", "silicone"],
  sexdoll: ["sex-dolls", "doll", "realistic", "lifelike"],
  gudiya: ["sex-dolls", "doll"],
  lube: ["gels-lubricants", "lubricant", "gel", "water-based", "massage"],
  lubricant: ["gels-lubricants", "lube", "gel", "water-based"],
  oil: ["gels-lubricants", "lubricant", "massage", "gel"],
  gel: ["gels-lubricants", "delay-gels-and-spray", "lubricant", "delay"],
  spray: ["delay-gels-and-spray", "delay", "timing", "stamina"],
  delay: ["delay-gels-and-spray", "spray", "stamina", "ring", "cock-rings"],
  timing: ["delay-gels-and-spray", "delay", "cock-rings", "sleeve"],
  vib: ["vibrator", "massagers-vibrators", "massager"],
  vibrater: ["vibrator", "massagers-vibrators", "massager"],
  vibrator: ["massagers-vibrators", "massager", "anal-vibrators", "bullet", "wand"],
  massager: ["massagers-vibrators", "prostate-massager", "vibrator", "wand"],
  sleeve: ["penis-sleeves", "sleeve", "reusable", "condom", "extender"],
  sleeves: ["penis-sleeves", "sleeve", "reusable", "condom", "extender"],
  condom: ["penis-sleeves", "sleeve", "crystal", "reusable"],
  pocket: ["masturbator", "stroker", "cup", "sucking"],
  stroker: ["masturbator", "cup", "pocket"],
  masturbator: ["masturbator", "stroker", "cup", "penis"],
  ring: ["cock-rings", "ring", "vibrating"],
  rings: ["cock-rings", "ring", "vibrating"],
  cage: ["chastity-cage", "chastity", "lock"],
  chastity: ["chastity-cage", "cage", "lock"],
  bdsm: ["fantasy-bdsm", "bdsm-kits", "handcuffs", "whip", "collar", "mask", "harness"],
  bondage: ["fantasy-bdsm", "bdsm-kits", "handcuffs", "restraint", "collar"],
  cuff: ["handcuffs", "restraint", "fantasy-bdsm"],
  cuffs: ["handcuffs", "restraint", "fantasy-bdsm"],
  whip: ["whip", "paddle", "flogger", "fantasy-bdsm"],
  plug: ["butt-plugs", "tail-butt-plugs", "anal"],
  anal: ["couples-anal-care", "butt-plugs", "anal-beads", "anal-vibrators", "prostate-massager"],
  beads: ["anal-beads", "anal", "couples-anal-care"],
  prostate: ["prostate-massager", "p-spot", "couples-anal-care", "men"],
  dildo: ["intimate-essentials", "dildo", "realistic", "suction"],
  breast: ["breast-enlargement", "womens-care", "pump"],
  kegel: ["kegel-balls", "womens-care", "pelvic"],
  lingerie: ["lingerie", "babydoll", "womens-care", "dress"],
};

const STRICT_WOMEN_SUBS = new Set([
  "breast-enlargement",
  "kegel-balls",
  "lingerie",
  "vagina-care",
]);

const STRICT_MEN_SUBS = new Set([
  "penis-sleeves",
  "masturbator",
  "cock-rings",
  "chastity-cage",
  "urethral",
  "penis-enlargement",
  "sex-dolls",
  "delay-gels-and-spray",
  "prostate-massager",
]);

function normalizeText(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
}

function singularize(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("es")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

export function inferProductAudience(p: SearchableProduct): Audience {
  const cat = (p.category || "").toLowerCase();
  const sub = (p.subCategory || "").toLowerCase();
  const highlightsText = (p.highlights ?? []).join(" ").toLowerCase();
  const nameLower = (p.name || "").toLowerCase();

  if (highlightsText.includes("gender:men") || highlightsText.includes("gender: male")) return "men";
  if (highlightsText.includes("gender:women") || highlightsText.includes("gender: female")) return "women";
  if (STRICT_MEN_SUBS.has(sub) || cat === "mens-wellness") return "men";
  if (STRICT_WOMEN_SUBS.has(sub) || cat === "womens-care" || cat === "intimate-essentials") return "women";
  if (nameLower.includes("for men") || nameLower.includes("male") || nameLower.includes("prostate") || nameLower.includes("penis")) {
    return "men";
  }
  if (nameLower.includes("for women") || nameLower.includes("female") || nameLower.includes("clit") || nameLower.includes("g-spot")) {
    return "women";
  }
  if (cat === "massagers-vibrators") return "women";
  if (cat === "fantasy-bdsm" || cat === "couples-anal-care") return "couples";
  return "unisex";
}

export function filterAndRankSearch<T extends SearchableProduct>(products: T[], rawQuery: string): T[] {
  let working = rawQuery.toLowerCase().replace(/₹|rs\.?|inr/gi, " ").trim();
  let minPrice: number | undefined;
  let maxPrice: number | undefined;
  let targetPrice: number | undefined;
  let budgetHint: "cheap" | "premium" | undefined;

  const rangeMatch = working.match(/(?:between\s+)?(\d{2,5})\s*(?:-|to|and)\s*(\d{2,5})/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (a > 0 && b > 0) {
      minPrice = Math.min(a, b);
      maxPrice = Math.max(a, b);
      working = working.replace(rangeMatch[0], " ");
    }
  }

  if (maxPrice === undefined) {
    const underMatch = working.match(
      /(?:under|below|upto|up\s*to|less\s*than|within|max|<=|<)\s*(\d{2,5})|(\d{2,5})\s*(?:ke\s*andar|se\s*kam|tak|or\s*less|below)/i
    );
    if (underMatch) {
      const val = Number(underMatch[1] || underMatch[2]);
      if (val > 0) {
        maxPrice = val;
        working = working.replace(underMatch[0], " ");
      }
    }
  }

  if (minPrice === undefined) {
    const overMatch = working.match(
      /(?:above|over|min|minimum|more\s*than|>=|>)\s*(\d{2,5})|(\d{2,5})\s*(?:\+|se\s*upar|se\s*zyada|or\s*more|above)/i
    );
    if (overMatch) {
      const val = Number(overMatch[1] || overMatch[2]);
      if (val > 0) {
        minPrice = val;
        working = working.replace(overMatch[0], " ");
      }
    }
  }

  const standaloneNumMatch = working.match(/\b(\d{3,5})\b/);
  if (standaloneNumMatch && maxPrice === undefined && minPrice === undefined) {
    const val = Number(standaloneNumMatch[1]);
    if (val >= 100 && val <= 99999) {
      targetPrice = val;
      maxPrice = Math.round(val * 1.15);
      working = working.replace(standaloneNumMatch[0], " ");
    }
  }

  if (/\b(cheap|sasta|saste|budget|lowest|low price)\b/i.test(working)) budgetHint = "cheap";
  else if (/\b(premium|luxury|expensive|costly|high end)\b/i.test(working)) budgetHint = "premium";

  const tokens = normalizeText(working)
    .split(" ")
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));

  let audienceHint: "men" | "women" | "couples" | undefined;
  for (const t of tokens) {
    if (MEN_KEYWORDS.has(t)) {
      audienceHint = "men";
      break;
    }
    if (WOMEN_KEYWORDS.has(t)) {
      audienceHint = "women";
      break;
    }
    if (COUPLES_KEYWORDS.has(t)) audienceHint = "couples";
  }

  if (
    minPrice === undefined &&
    maxPrice === undefined &&
    targetPrice === undefined &&
    tokens.length === 0 &&
    !budgetHint
  ) {
    return products;
  }

  const scored: Array<{ product: T; score: number }> = [];

  for (const p of products) {
    const price = p.effectivePrice ?? p.price ?? 0;
    if (minPrice !== undefined && price < minPrice) continue;
    if (maxPrice !== undefined && price > maxPrice) continue;

    const audience = inferProductAudience(p);
    const name = (p.name || "").toLowerCase();
    const cat = (p.category || "").toLowerCase();
    const sub = (p.subCategory || "").toLowerCase();
    const sku = (p.sku || "").toLowerCase();
    const highlights = (p.highlights ?? []).join(" ").toLowerCase();
    const desc = (p.description || "").toLowerCase();
    const wordSet = new Set(normalizeText(`${name} ${sub} ${cat} ${highlights}`).split(" "));

    if (tokens.length === 0) {
      let score = 20;
      if (targetPrice !== undefined) {
        score += Math.max(0, 30 - Math.abs(targetPrice - price) / Math.max(50, targetPrice * 0.05));
      }
      if (audienceHint && audience === audienceHint) score += 25;
      if ((p.totalReviews ?? 0) > 0) score += 6;
      if (p.isSaleActive) score += 4;
      scored.push({ product: p, score });
      continue;
    }

    if (audienceHint === "men" && audience === "women") continue;
    if (audienceHint === "women" && audience === "men") continue;

    let score = 0;
    let matchedCoreTokens = 0;

    for (const token of tokens) {
      const sing = singularize(token);
      const syns = SYNONYM_MAP[token] || SYNONYM_MAP[sing] || [];
      let tokenScore = 0;

      if (wordSet.has(token) || wordSet.has(sing)) tokenScore += 32;
      else if (name.includes(token) || name.includes(sing)) tokenScore += 22;

      if (sub.includes(token) || sub.includes(sing)) tokenScore += 28;
      if (cat.includes(token) || cat.includes(sing)) tokenScore += 18;
      if (sku && sku.includes(token)) tokenScore += 36;
      if (highlights.includes(token)) tokenScore += 14;
      if (desc.includes(token)) tokenScore += 7;

      if (syns.length > 0) {
        let bestSynScore = 0;
        for (const s of syns) {
          if (sub === s || cat === s) bestSynScore = Math.max(bestSynScore, 24);
          else if (wordSet.has(s)) bestSynScore = Math.max(bestSynScore, 18);
          else if (name.includes(s) || highlights.includes(s)) bestSynScore = Math.max(bestSynScore, 12);
          else if (desc.includes(s)) bestSynScore = Math.max(bestSynScore, 5);
        }
        tokenScore += bestSynScore;
      }

      if (tokenScore > 0) {
        matchedCoreTokens += 1;
        score += tokenScore;
      }
    }

    if (audienceHint) {
      if (audience === audienceHint) score += 26;
      else if (audience === "couples" || audience === "unisex") score += 6;
    }

    if (matchedCoreTokens === 0) continue;
    if (tokens.length > 1 && matchedCoreTokens === tokens.length) score += 30;

    if (targetPrice !== undefined) {
      score += Math.max(0, 20 - Math.abs(targetPrice - price) / Math.max(50, targetPrice * 0.08));
    }
    if ((p.totalReviews ?? 0) > 0) score += Math.min(8, (p.averageRating ?? 4) * 1.2);
    if ((p.stock ?? 0) > 0) score += 3;

    scored.push({ product: p, score });
  }

  scored.sort((a, b) => {
    if (budgetHint === "cheap") {
      if (Math.abs(a.score - b.score) < 12) return a.product.effectivePrice - b.product.effectivePrice;
    } else if (budgetHint === "premium") {
      if (Math.abs(a.score - b.score) < 12) return b.product.effectivePrice - a.product.effectivePrice;
    }
    return b.score - a.score;
  });

  return scored.map((s) => s.product);
}

const CORE_TYPE_WORDS = [
  "doll",
  "torso",
  "masturbator",
  "stroker",
  "cup",
  "sleeve",
  "extender",
  "condom",
  "ring",
  "chastity",
  "cage",
  "urethral",
  "enlargement",
  "pump",
  "delay",
  "spray",
  "vibrator",
  "massager",
  "wand",
  "bullet",
  "rabbit",
  "dildo",
  "suction",
  "prostate",
  "plug",
  "beads",
  "anal",
  "stainless",
  "steel",
  "harness",
  "handcuffs",
  "whip",
  "mask",
  "collar",
  "gag",
  "clamp",
  "bdsm",
  "kit",
  "lubricant",
  "lube",
  "gel",
  "breast",
  "kegel",
  "lingerie",
  "thong",
];

export function buildSmartProductRecommendations<T extends SearchableProduct>(
  currentProduct: T,
  allProducts: T[]
): { related: T[]; exploreMore: T[] } {
  const audience = inferProductAudience(currentProduct);
  const currentCat = (currentProduct.category || "").trim().toLowerCase();
  const currentSub = (currentProduct.subCategory || "").trim().toLowerCase();
  const coreWords = normalizeText(`${currentProduct.name} ${currentSub}`)
    .split(" ")
    .filter((w) => CORE_TYPE_WORDS.some((tw) => w.includes(tw)));
  const currentNameTokens = new Set(
    normalizeText(currentProduct.name)
      .split(" ")
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
  const currentPrice = currentProduct.effectivePrice ?? currentProduct.price ?? 0;

  const relatedScored: Array<{ product: T; score: number }> = [];

  for (const cand of allProducts) {
    if (cand.id === currentProduct.id) continue;
    const candCat = (cand.category || "").trim().toLowerCase();
    const candSub = (cand.subCategory || "").trim().toLowerCase();
    const candAud = inferProductAudience(cand);
    const candText = normalizeText(`${cand.name} ${candSub} ${(cand.highlights ?? []).join(" ")}`);
    const candTokens = new Set(candText.split(" ").filter((w) => w.length >= 3));

    if (audience === "men" && candAud === "women") continue;
    if (audience === "women" && candAud === "men") continue;

    let score = 0;
    if (currentSub && candSub && candSub === currentSub) score += 500;

    let typeMatches = 0;
    for (const tw of coreWords) {
      if (candText.includes(tw)) typeMatches += 1;
    }
    score += typeMatches * 140;

    if (currentCat && candCat === currentCat) score += 120;
    if (candAud === audience) score += 90;
    else if (candAud === "couples" || candAud === "unisex") score += 20;

    let overlap = 0;
    for (const t of currentNameTokens) {
      if (candTokens.has(t)) overlap += 1;
    }
    score += overlap * 16;

    if (currentPrice > 0) {
      const ratio = Math.abs((cand.effectivePrice ?? cand.price) - currentPrice) / Math.max(100, currentPrice);
      if (ratio < 0.35) score += 15;
    }
    if ((cand.totalReviews ?? 0) > 0) score += 8;

    if (score >= 90) {
      relatedScored.push({ product: cand, score });
    }
  }

  relatedScored.sort((a, b) => b.score - a.score);
  const related = relatedScored.slice(0, 12).map((x) => x.product);
  const usedIds = new Set<string>([currentProduct.id, ...related.map((r) => r.id)]);

  const exploreScored: Array<{ product: T; score: number }> = [];
  for (const cand of allProducts) {
    if (usedIds.has(cand.id)) continue;
    const candCat = (cand.category || "").trim().toLowerCase();
    const candAud = inferProductAudience(cand);

    if (audience === "men" && candAud === "women") continue;
    if (audience === "women" && candAud === "men") continue;

    let score = 0;
    if (candAud === audience) score += 100;
    else if (candAud === "couples") score += 55;
    else if (candAud === "unisex") score += 45;
    if (currentCat && candCat === currentCat) score += 65;
    if (candCat === "gels-lubricants") score += 25;
    if ((cand.totalReviews ?? 0) > 0) score += 15;
    if (cand.isSaleActive) score += 12;

    exploreScored.push({ product: cand, score });
  }

  exploreScored.sort((a, b) => b.score - a.score);
  const exploreMore: T[] = [];
  const subCount = new Map<string, number>();
  for (const item of exploreScored) {
    if (exploreMore.length >= 15) break;
    const subKey = (item.product.subCategory || item.product.category || "other").toLowerCase();
    const cnt = subCount.get(subKey) ?? 0;
    if (cnt < 3 || exploreScored.length < 20) {
      exploreMore.push(item.product);
      subCount.set(subKey, cnt + 1);
    }
  }

  return { related, exploreMore };
}

function getVarietyTypeKey(p: SearchableProduct): string {
  if (p.subCategory && p.subCategory.trim()) {
    return p.subCategory.trim().toLowerCase();
  }
  const nameLower = (p.name || "").toLowerCase();
  const typeBuckets = [
    "rabbit",
    "wand",
    "bullet",
    "panty",
    "wearable",
    "tongue",
    "clit",
    "suction",
    "egg",
    "strapon",
    "strap-on",
    "double",
    "realistic",
    "liquid",
    "silicone",
    "jelly",
    "playboy",
    "delay",
    "spray",
    "fruit",
    "body",
  ];
  for (const tb of typeBuckets) {
    if (nameLower.includes(tb)) return `type:${tb}`;
  }
  return `cat:${(p.category || "other").toLowerCase()}`;
}

function interleaveSubTypeBuckets<T extends SearchableProduct>(list: T[]): T[] {
  if (list.length <= 2) return list;
  const buckets = new Map<string, T[]>();
  for (const p of list) {
    const k = getVarietyTypeKey(p);
    const arr = buckets.get(k) ?? [];
    arr.push(p);
    buckets.set(k, arr);
  }
  const queues = Array.from(buckets.values());
  if (queues.length <= 1) return list;

  const out: T[] = [];
  let round = 0;
  while (out.length < list.length) {
    let added = false;
    for (const q of queues) {
      if (round < q.length) {
        out.push(q[round]);
        added = true;
      }
    }
    if (!added) break;
    round++;
  }
  return out;
}

export function interleaveProductsForVariety<T extends SearchableProduct>(
  products: T[],
  categorySlug = "all"
): T[] {
  if (products.length <= 2) return products;
  const catLower = (categorySlug || "all").trim().toLowerCase();
  if (catLower && catLower !== "all") {
    return interleaveSubTypeBuckets(products);
  }

  const catBuckets = new Map<string, T[]>();
  for (const p of products) {
    const ck = (p.category || "other").trim().toLowerCase();
    const arr = catBuckets.get(ck) ?? [];
    arr.push(p);
    catBuckets.set(ck, arr);
  }
  const interleavedQueues = Array.from(catBuckets.values()).map((items) =>
    interleaveSubTypeBuckets(items)
  );
  if (interleavedQueues.length <= 1) {
    return interleavedQueues[0] ?? products;
  }

  const out: T[] = [];
  let round = 0;
  while (out.length < products.length) {
    let added = false;
    for (const q of interleavedQueues) {
      if (round < q.length) {
        out.push(q[round]);
        added = true;
      }
    }
    if (!added) break;
    round++;
  }
  return out;
}

