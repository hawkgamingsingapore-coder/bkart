"""All-in-one B Kart catalog importer: Flipkart fetch -> Cloudflare R2 (bucket root) -> Firebase RTDB & Firestore.

Usage:
  python scripts/import_catalog_all_in_one.py
  python scripts/import_catalog_all_in_one.py --reviews-limit 15 --workers 6
  python scripts/import_catalog_all_in_one.py --dry-run

Reads credentials strictly from backend/.env (never hardcoded).
Skips anti-bot/CAPTCHA-gated sources (e.g., Meesho/Amazon) cleanly without bypassing protections.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import boto3
import requests
from rich.console import Console
from rich.panel import Panel
from rich.progress import (
    BarColumn,
    MofNCompleteColumn,
    Progress,
    SpinnerColumn,
    TextColumn,
    TimeElapsedColumn,
)
from rich.table import Table

from upload_to_r2 import (
    BACKEND_DIR,
    DEFAULT_MANIFEST_PATH,
    build_media_jobs,
    create_http_session,
    download_bytes_with_retry,
    download_hls_as_mp4,
    guess_image_ext,
    r2_object_exists,
    require_r2_config,
)

DEFAULT_CURATED_PATH = BACKEND_DIR / "data" / "curated-products-catalog.json"
DEFAULT_READY_OUTPUT = BACKEND_DIR / "data" / "ready-catalog.json"

console = Console()


def slugify(text: str, suffix: str = "") -> str:
    base = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:68]
    if suffix:
        return f"{base}-{suffix.lower()}"
    return base or "product"


def find_all_dicts(obj: Any, predicate: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if isinstance(obj, dict):
        if predicate(obj):
            out.append(obj)
        for v in obj.values():
            out.extend(find_all_dicts(v, predicate))
    elif isinstance(obj, list):
        for v in obj:
            out.extend(find_all_dicts(v, predicate))
    return out


def extract_flipkart_initial_state(html: str) -> dict[str, Any] | None:
    m = re.search(r"window\.__INITIAL_STATE__\s*=\s*(\{.*?\});\s*</script>", html, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except Exception:
        return None


def parse_inr_number(val: Any) -> int:
    if val is None or isinstance(val, bool):
        return 0
    if isinstance(val, (int, float)):
        return int(round(float(val)))
    cleaned = re.sub(r"[^\d.]", "", str(val))
    try:
        return int(round(float(cleaned))) if cleaned else 0
    except ValueError:
        return 0


def normalize_flipkart_image(url: str, width: int = 1500, quality: int = 90) -> str:
    if not url:
        return url
    out = (
        url.replace("{@width}", str(width))
        .replace("{@height}", str(width))
        .replace("{@quality}", str(quality))
    )
    out = re.sub(r"/image/\d+/\d+/", f"/image/{width}/{width}/", out)
    out = re.sub(r"/blobio/\d+/\d+/", f"/blobio/{width}/{width}/", out)
    return out


def extract_flipkart_pdp(session: requests.Session, entry: dict[str, Any], reviews_limit: int) -> tuple[dict[str, Any] | None, list[dict[str, Any]], str | None]:
    url = entry["cleanUrl"]
    pid = entry["sourceProductId"]
    product_id = entry["id"]

    try:
        resp = session.get(url, timeout=18)
        if resp.status_code != 200:
            return None, [], f"HTTP {resp.status_code}"
    except Exception as exc:
        return None, [], str(exc)

    state = extract_flipkart_initial_state(resp.text)
    if not state:
        return None, [], "NO_INITIAL_STATE"

    mws = state.get("multiWidgetState") or {}
    pdr = mws.get("pageDataResponse") or {}
    schemas = (pdr.get("seoData") or {}).get("schema") or []
    prod_schema = next((x for x in schemas if isinstance(x, dict) and ("offers" in x or "sku" in x)), {})
    slots = (mws.get("widgetsData") or {}).get("slots") or []

    raw_name = str(prod_schema.get("name") or entry.get("suggestedName") or "Product").strip()
    brand_name = ""
    if isinstance(prod_schema.get("brand"), dict):
        brand_name = str(prod_schema["brand"].get("name") or "").strip()

    # Description
    raw_desc = str(prod_schema.get("description") or "").strip()
    if not raw_desc or "Flipkart.com" in raw_desc:
        raw_desc = f"{raw_name} — {entry.get('subStyle', entry.get('categoryName', 'Streetwear'))}. Quality checked for everyday wear with fast dispatch across India."

    # Pricing (mrp + selling price)
    offers = prod_schema.get("offers") or {}
    price = parse_inr_number(offers.get("price"))
    mrp = 0
    pricing_objs = find_all_dicts(slots, lambda o: "mrp" in o or "finalPrice" in o or "fsp" in o)
    for po in pricing_objs:
        if not price and po.get("finalPrice"):
            price = parse_inr_number(po["finalPrice"])
        if not price and po.get("fsp"):
            price = parse_inr_number(po["fsp"])
        if not mrp and po.get("mrp"):
            mrp = parse_inr_number(po["mrp"])
    if price <= 0:
        price = 799
    if mrp <= price:
        mrp = int(round(price * 1.45))

    # Gallery images
    raw_images = [normalize_flipkart_image(u, 1500, 90) for u in (prod_schema.get("image") or []) if isinstance(u, str) and u.startswith("http")]
    if not raw_images:
        return None, [], "NO_IMAGES"

    # Product videos if any non-recommendation slot has m3u8/mp4
    videos: list[str] = []
    for sl in slots:
        sl_str = json.dumps(sl)
        if "recommendation" in sl_str.lower() or "similar" in sl_str.lower():
            continue
        for v in re.findall(r"https://[^\"'\s\\]+\.(?:m3u8|mp4)", sl_str):
            if v not in videos:
                videos.append(v)

    # Sizes & Color
    slots_head_json = json.dumps(slots[:14])
    raw_sizes = re.findall(r'"(?:text|value|title|label)"\s*:\s*"(XS|S|M|L|XL|XXL|3XL|Free Size|6|7|8|9|10|11|28|30|32|34|36)"', slots_head_json)
    sizes: list[str] = []
    for sz in raw_sizes:
        if sz not in sizes:
            sizes.append(sz)
    if not sizes:
        sizes = ["7", "8", "9", "10"] if entry["category"] == "sneakers" else (["28", "30", "32", "34"] if entry["category"] == "baggy-jeans-cargos" else ["M", "L", "XL"])

    color_val = str(prod_schema.get("color") or "").strip()
    color_map = {"BLAC": "Black", "BLK": "Black", "WHIT": "White", "BRWN": "Brown", "BEIG": "Beige", "GREY": "Grey", "GREN": "Green", "BLUE": "Blue", "NAVY": "Navy"}
    clean_color = color_map.get(color_val.upper(), color_val.title()) if color_val else ""
    colors = [clean_color] if clean_color else []

    highlights = [
        f"Category: {entry.get('categoryName', entry['category'])}",
        f"Style: {entry.get('subStyle', 'Streetwear Edition')}",
    ]
    if brand_name:
        highlights.append(f"Brand: {brand_name}")
    highlights.append("Quality Checked & COD Available Across India")

    in_stock = "OutOfStock" not in str(offers.get("availability", ""))
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    product_record: dict[str, Any] = {
        "id": product_id,
        "name": raw_name,
        "slug": slugify(raw_name, pid[-4:]),
        "category": entry["category"],
        "description": raw_desc,
        "highlights": highlights,
        "sizes": sizes,
        "colors": colors,
        "mrp": mrp,
        "price": price,
        "stock": 35 if in_stock else 15,
        "images": raw_images[:8],
        "videos": videos[:2],
        "isNew": False,
        "isOnSale": False,
        "saleDiscountPercent": 0,
        "saleStartsAt": None,
        "saleEndsAt": None,
        "saleMovedToAllAt": None,
        "createdAt": now_iso,
        "updatedAt": now_iso,
    }

    # Fetch top 10-20 reviews from /product-reviews/ page 1 (+ page 2 if needed)
    collected_reviews: list[dict[str, Any]] = []
    seen_rev_ids: set[str] = set()
    agg = prod_schema.get("aggregateRating") or {}
    rev_count_avail = int(agg.get("reviewCount") or 0)

    if rev_count_avail > 0 and reviews_limit > 0:
        rev_base = url.replace("/p/", "/product-reviews/")
        max_pages = 2 if reviews_limit > 10 else 1
        for page_num in range(1, max_pages + 1):
            if len(collected_reviews) >= reviews_limit:
                break
            sep = "&" if "?" in rev_base else "?"
            page_url = f"{rev_base}{sep}page={page_num}"
            try:
                rr = session.get(page_url, timeout=15)
                if rr.status_code != 200:
                    break
                rstate = extract_flipkart_initial_state(rr.text)
                if not rstate:
                    break
                rslots = (rstate.get("multiWidgetState", {}).get("widgetsData") or {}).get("slots") or []
                rev_nodes = find_all_dicts(rslots, lambda o: o.get("type") == "ProductReviewValue")
                if not rev_nodes:
                    break
                for node in rev_nodes:
                    if len(collected_reviews) >= reviews_limit:
                        break
                    rid_raw = str(node.get("id") or "")
                    rid = f"rev_{pid.lower()}_{hashlib.md5((rid_raw or str(len(collected_reviews))).encode()).hexdigest()[:10]}"
                    if rid in seen_rev_ids:
                        continue
                    seen_rev_ids.add(rid)

                    rating = max(1, min(5, int(node.get("rating") or 5)))
                    title_txt = str(node.get("title") or "").strip()
                    body_txt = str(node.get("text") or "").strip()
                    comment = f"{title_txt} — {body_txt}".strip(" —") if title_txt and body_txt else (body_txt or title_txt or "Nice quality product.")
                    author = str(node.get("author") or "Verified Buyer").strip() or "Verified Buyer"

                    rev_imgs: list[str] = []
                    for im in (node.get("images") or [])[:3]:
                        val = (im.get("value") or {}) if isinstance(im, dict) else {}
                        raw_im_url = val.get("imageURL")
                        if not raw_im_url and val.get("imageId"):
                            raw_im_url = f"https://rukminim1.flixcart.com/blobio/1200/1200/imr/{val['imageId']}?q=90"
                        if raw_im_url:
                            rev_imgs.append(normalize_flipkart_image(raw_im_url, 1200, 90))

                    collected_reviews.append({
                        "id": rid,
                        "productId": product_id,
                        "author": author,
                        "rating": rating,
                        "comment": comment,
                        "images": rev_imgs,
                        "videos": [],
                        "verifiedPurchase": bool(node.get("certifiedBuyer", True)),
                        "createdAt": now_iso,
                    })
            except Exception:
                break

    return product_record, collected_reviews, None


def main() -> int:
    parser = argparse.ArgumentParser(description="All-in-one B Kart catalog fetch + R2 root upload + Firebase sync")
    parser.add_argument("--input", type=Path, default=DEFAULT_CURATED_PATH, help="Path to curated-products-catalog.json")
    parser.add_argument("--output", type=Path, default=DEFAULT_READY_OUTPUT, help="Path to write ready-catalog.json")
    parser.add_argument("--reviews-limit", type=int, default=15, help="Max top reviews per product (default: 15)")
    parser.add_argument("--limit", type=int, default=0, help="Optional cap on products to import (0 = all)")
    parser.add_argument("--workers", type=int, default=6, help="Parallel workers (default: 6)")
    parser.add_argument("--dry-run", action="store_true", help="Fetch metadata only without uploading to R2 or Firebase")
    parser.add_argument("--no-firebase", action="store_true", help="Skip Firebase sync step")
    args = parser.parse_args()

    if not args.input.exists():
        console.print(f"[red]Input catalog not found:[/red] {args.input}")
        return 1

    cfg = require_r2_config()
    curated = json.loads(args.input.read_text(encoding="utf-8"))
    entries = curated.get("products", [])
    fk_entries = [e for e in entries if e.get("source") == "flipkart"]
    gated_entries = [e for e in entries if e.get("source") != "flipkart"]

    if args.limit > 0:
        fk_entries = fk_entries[: args.limit]

    prefix_label = f"{cfg['prefix']}/" if cfg["prefix"] else "(bucket root: products/, videos/, reviews/)"
    console.print(
        Panel.fit(
            f"[bold yellow]B Kart All-in-One Importer[/bold yellow]\n"
            f"R2 Bucket: [cyan]{cfg['bucket']}[/cyan] -> [green]{prefix_label}[/green]\n"
            f"Public Base: [blue]{cfg['public_url']}[/blue]\n"
            f"Flipkart Products: [bold]{len(fk_entries)}[/bold] | "
            f"Skipped Gated (Meesho/Amazon): [yellow]{len(gated_entries)}[/yellow]\n"
            f"Reviews Cap: [cyan]{args.reviews_limit}[/cyan] per product | Weekly Sale: [green]OFF (0)[/green]",
            border_style="yellow",
        )
    )

    # Step 1: Fetch Flipkart products & top reviews
    thread_local = threading.local()

    def get_http() -> requests.Session:
        if not hasattr(thread_local, "http"):
            thread_local.http = create_http_session()
        return thread_local.http

    def get_s3() -> Any:
        if not hasattr(thread_local, "s3"):
            thread_local.s3 = boto3.client(
                "s3",
                endpoint_url=cfg["endpoint"],
                aws_access_key_id=cfg["access_key"],
                aws_secret_access_key=cfg["secret_key"],
                region_name="auto",
            )
        return thread_local.s3

    products_out: list[dict[str, Any]] = []
    reviews_out: list[dict[str, Any]] = []
    fetch_failures: list[dict[str, str]] = []

    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(bar_width=32),
        MofNCompleteColumn(),
        TimeElapsedColumn(),
        console=console,
    ) as progress:
        t1 = progress.add_task("[bold cyan]Fetching products & top reviews...", total=len(fk_entries))
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            fmap = {
                pool.submit(extract_flipkart_pdp, get_http(), entry, args.reviews_limit): entry
                for entry in fk_entries
            }
            for fut in as_completed(fmap):
                entry = fmap[fut]
                try:
                    prod, revs, err = fut.result()
                    if err or not prod:
                        fetch_failures.append({"id": entry["id"], "url": entry["cleanUrl"], "error": err or "Unknown"})
                    else:
                        products_out.append(prod)
                        reviews_out.extend(revs)
                except Exception as exc:
                    fetch_failures.append({"id": entry["id"], "url": entry["cleanUrl"], "error": str(exc)})
                progress.advance(t1, 1)

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    categories_out = [
        {**c, "createdAt": c.get("createdAt") or now_iso}
        for c in curated.get("categories", [])
    ]

    catalog_doc: dict[str, Any] = {
        "generatedAt": now_iso,
        "r2Bucket": cfg["bucket"],
        "r2MediaPrefix": cfg["prefix"],
        "r2PublicBaseUrl": cfg["public_url"],
        "categories": categories_out,
        "products": products_out,
        "reviews": reviews_out,
        "summary": {
            "categoriesCount": len(categories_out),
            "productsCount": len(products_out),
            "reviewsCount": len(reviews_out),
            "skippedGatedCount": len(gated_entries),
            "fetchFailureCount": len(fetch_failures),
        },
    }

    jobs = build_media_jobs(catalog_doc, cfg["prefix"], cfg["public_url"])
    console.print(
        f"[cyan]Fetched[/cyan] {len(products_out)} products & {len(reviews_out)} reviews -> "
        f"[bold]{len(jobs)}[/bold] media files queued for R2 root."
    )

    if args.dry_run:
        args.output.write_text(json.dumps(catalog_doc, indent=2, ensure_ascii=False), encoding="utf-8")
        console.print(f"[green]Dry-run JSON saved:[/green] {args.output}")
        return 0

    # Step 2: Upload media to R2 root
    url_map: dict[str, str] = {}
    upload_failures: list[dict[str, str]] = []
    uploaded_bytes = 0
    uploaded_count = 0
    skipped_count = 0

    def upload_job(job: dict[str, str]) -> tuple[str, str, int, str]:
        s3 = get_s3()
        http = get_http()
        key = job["r2_key"]
        src = job["source_url"]
        pub_url = f"{cfg['public_url']}/{key}"

        existing_len = r2_object_exists(s3, cfg["bucket"], key)
        if existing_len is not None and existing_len > 0:
            return ("SKIP", key, existing_len, pub_url)

        if ".m3u8" in src:
            payload = download_hls_as_mp4(http, src)
            ct = "video/mp4"
        else:
            payload, resp_ct = download_bytes_with_retry(http, src)
            _, ct = guess_image_ext(src, resp_ct)
            if job["kind"].endswith("video") and resp_ct:
                ct = resp_ct.split(";")[0].strip()

        s3.put_object(
            Bucket=cfg["bucket"],
            Key=key,
            Body=payload,
            ContentType=ct,
            CacheControl="public, max-age=31536000, immutable",
        )
        return ("UP", key, len(payload), pub_url)

    started = time.time()
    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(bar_width=32),
        MofNCompleteColumn(),
        TimeElapsedColumn(),
        console=console,
    ) as progress:
        t2 = progress.add_task("[bold cyan]Uploading media to b-kart root...", total=len(jobs))
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            fmap = {pool.submit(upload_job, job): job for job in jobs}
            for fut in as_completed(fmap):
                job = fmap[fut]
                try:
                    st, key, sz, pub = fut.result()
                    url_map[job["source_url"]] = pub
                    if st == "SKIP":
                        skipped_count += 1
                    else:
                        uploaded_count += 1
                        uploaded_bytes += sz
                except Exception as exc:
                    upload_failures.append({"key": job["r2_key"], "source_url": job["source_url"], "error": str(exc)})
                progress.advance(t2, 1)

    def rewrite_urls(urls: list[str]) -> list[str]:
        return [url_map.get(u, u) for u in urls]

    for prod in products_out:
        prod["images"] = rewrite_urls(prod.get("images", []))
        prod["videos"] = rewrite_urls(prod.get("videos", []))
    for rev in reviews_out:
        rev["images"] = rewrite_urls(rev.get("images", []))
        rev["videos"] = rewrite_urls(rev.get("videos", []))

    catalog_doc["r2SyncedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    args.output.write_text(json.dumps(catalog_doc, indent=2, ensure_ascii=False), encoding="utf-8")

    manifest = {
        "bucket": cfg["bucket"],
        "prefix": cfg["prefix"],
        "publicBaseUrl": cfg["public_url"],
        "uploadedCount": uploaded_count,
        "skippedCount": skipped_count,
        "failedCount": len(upload_failures),
        "uploadedMB": round(uploaded_bytes / (1024 * 1024), 2),
        "elapsedSeconds": round(time.time() - started, 2),
        "failures": upload_failures[:20],
        "fetchFailures": fetch_failures[:20],
    }
    DEFAULT_MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    # Step 3: Sync products + categories + reviews into Firebase
    if not args.no_firebase:
        console.print("[bold cyan]Pushing categories, products & reviews to Firebase...[/bold cyan]")
        npx_bin = shutil.which("npx") or "npx"
        subprocess.run(
            [npx_bin, "tsx", "scripts/sync_catalog_to_firebase.ts", "--catalog", str(args.output)],
            cwd=str(BACKEND_DIR),
            check=True,
        )

    tbl = Table(title="All-in-One Import Summary")
    tbl.add_column("Metric", style="cyan")
    tbl.add_column("Value", style="bold green")
    tbl.add_row("Products Imported", str(len(products_out)))
    tbl.add_row("Reviews Imported", str(len(reviews_out)))
    tbl.add_row("R2 Uploaded / Skipped", f"{uploaded_count} / {skipped_count}")
    tbl.add_row("R2 Upload Failures", str(len(upload_failures)))
    tbl.add_row("Data Transferred", f"{uploaded_bytes / (1024 * 1024):.2f} MB")
    tbl.add_row("Skipped Gated (Meesho/Amazon)", str(len(gated_entries)))
    tbl.add_row("Output Catalog JSON", str(args.output))
    console.print(tbl)

    return 0


if __name__ == "__main__":
    sys.exit(main())
