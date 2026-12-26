"""Upload all B Kart catalog images and videos from ready-catalog.json to Cloudflare R2.

Reads credentials strictly from backend/.env (never hardcoded), uploads media into a
dedicated isolated folder prefix (default: bkart-store/), stitches HLS .m3u8 fMP4 product
videos into playable .mp4 files, prints live terminal progress, and updates
ready-catalog.json with R2 public URLs after creating a local backup.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import boto3
import requests
from botocore.exceptions import ClientError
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

BACKEND_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = BACKEND_DIR / ".env"
DEFAULT_CATALOG_PATH = BACKEND_DIR / "data" / "ready-catalog.json"
DEFAULT_MANIFEST_PATH = BACKEND_DIR / "data" / "r2-upload-manifest.json"

console = Console()
print_lock = threading.Lock()


def load_env_file(env_path: Path) -> dict[str, str]:
    """Load simple KEY=VALUE lines from an env file into a dict and os.environ."""
    values: dict[str, str] = {}
    if not env_path.exists():
        return values
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and ((val[0] == '"' and val[-1] == '"') or (val[0] == "'" and val[-1] == "'")):
            val = val[1:-1]
        values[key] = val
        os.environ.setdefault(key, val)
    return values


def require_r2_config() -> dict[str, str]:
    """Validate required R2 environment variables."""
    load_env_file(ENV_PATH)
    required = [
        "CLOUDFLARE_R2_ACCESS_KEY_ID",
        "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
        "CLOUDFLARE_R2_ENDPOINT",
        "CLOUDFLARE_R2_BUCKET_NAME",
        "CLOUDFLARE_R2_PUBLIC_URL",
    ]
    missing = [k for k in required if not os.environ.get(k, "").strip()]
    if missing:
        raise RuntimeError(
            f"Missing R2 variables in {ENV_PATH}: {', '.join(missing)}"
        )
    prefix = os.environ.get("R2_FOLDER_PREFIX", "").strip().strip("/")
    return {
        "access_key": os.environ["CLOUDFLARE_R2_ACCESS_KEY_ID"].strip(),
        "secret_key": os.environ["CLOUDFLARE_R2_SECRET_ACCESS_KEY"].strip(),
        "endpoint": os.environ["CLOUDFLARE_R2_ENDPOINT"].strip().rstrip("/"),
        "bucket": os.environ["CLOUDFLARE_R2_BUCKET_NAME"].strip(),
        "public_url": os.environ["CLOUDFLARE_R2_PUBLIC_URL"].strip().rstrip("/"),
        "prefix": prefix,
    }


def join_r2_key(prefix: str, *parts: str) -> str:
    cleaned = [p.strip("/") for p in [prefix, *parts] if p and p.strip("/")]
    return "/".join(cleaned)


def guess_image_ext(url: str, content_type: str | None) -> tuple[str, str]:
    """Return normalized (extension, mime_type) for an image URL or response header."""
    ct = (content_type or "").split(";")[0].strip().lower()
    mapping = {
        "image/jpeg": ("jpg", "image/jpeg"),
        "image/jpg": ("jpg", "image/jpeg"),
        "image/png": ("png", "image/png"),
        "image/webp": ("webp", "image/webp"),
        "image/avif": ("avif", "image/avif"),
        "image/gif": ("gif", "image/gif"),
    }
    if ct in mapping:
        return mapping[ct]
    path_lower = urlparse(url).path.lower()
    for ext in ("jpeg", "jpg", "png", "webp", "avif", "gif"):
        if path_lower.endswith(f".{ext}"):
            norm = "jpg" if ext == "jpeg" else ext
            return norm, f"image/{'jpeg' if norm == 'jpg' else norm}"
    return "jpg", "image/jpeg"


def create_http_session() -> requests.Session:
    """Create a thread-local HTTP session with realistic browser headers."""
    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept": "*/*",
            "Accept-Language": "en-IN,en;q=0.9",
        }
    )
    return session


def download_bytes_with_retry(session: requests.Session, url: str, timeout: int = 25) -> tuple[bytes, str]:
    """Download binary payload with 3 retries."""
    last_err: Exception | None = None
    for attempt in range(3):
        try:
            resp = session.get(url, timeout=timeout)
            resp.raise_for_status()
            return resp.content, resp.headers.get("Content-Type", "")
        except Exception as exc:
            last_err = exc
            time.sleep(0.8 * (attempt + 1))
    assert last_err is not None
    raise last_err


def download_hls_as_mp4(session: requests.Session, master_url: str) -> bytes:
    """Download an HLS fMP4 .m3u8 stream (best quality variant) and stitch init + segments into MP4 bytes."""
    master_bytes, _ = download_bytes_with_retry(session, master_url)
    master_text = master_bytes.decode("utf-8", errors="ignore")

    # Select highest bandwidth stream variant if master playlist
    best_bw = -1
    best_variant_url = master_url
    lines = [ln.strip() for ln in master_text.splitlines() if ln.strip()]
    for idx, line in enumerate(lines):
        if line.startswith("#EXT-X-STREAM-INF"):
            bw = 0
            for part in line.split(","):
                if "BANDWIDTH=" in part:
                    try:
                        bw = int(part.split("BANDWIDTH=", 1)[1])
                    except ValueError:
                        bw = 0
            if idx + 1 < len(lines) and not lines[idx + 1].startswith("#"):
                candidate = urljoin(master_url, lines[idx + 1])
                if bw > best_bw:
                    best_bw = bw
                    best_variant_url = candidate

    playlist_bytes, _ = download_bytes_with_retry(session, best_variant_url)
    playlist_text = playlist_bytes.decode("utf-8", errors="ignore")

    chunks: list[bytes] = []
    init_uri: str | None = None
    segment_uris: list[str] = []

    for raw in playlist_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-MAP:"):
            # Extract URI="..."
            if 'URI="' in line:
                part = line.split('URI="', 1)[1].split('"', 1)[0]
                init_uri = urljoin(best_variant_url, part)
        elif not line.startswith("#"):
            segment_uris.append(urljoin(best_variant_url, line))

    if not segment_uris:
        raise RuntimeError(f"No segments found in HLS playlist: {best_variant_url}")

    if init_uri:
        init_bytes, _ = download_bytes_with_retry(session, init_uri)
        chunks.append(init_bytes)

    for seg_url in segment_uris:
        seg_bytes, _ = download_bytes_with_retry(session, seg_url)
        chunks.append(seg_bytes)

    return b"".join(chunks)


def build_media_jobs(catalog: dict[str, Any], prefix: str, public_base: str) -> list[dict[str, str]]:
    """Collect deduplicated image and video upload jobs from catalog JSON (supports colorVariants + bucket root)."""
    jobs: list[dict[str, str]] = []
    seen_sources: set[str] = set()

    def queue_image(pid: str, url: str, idx: int, name_prefix: str = "img") -> None:
        if not url or url.startswith(public_base) or url in seen_sources:
            return
        seen_sources.add(url)
        short_hash = hashlib.md5(url.encode("utf-8")).hexdigest()[:8]
        ext, mime = guess_image_ext(url, None)
        key = join_r2_key(prefix, "products", pid, f"{name_prefix}_{idx:02d}_{short_hash}.{ext}")
        jobs.append(
            {
                "kind": "product_image",
                "product_id": pid,
                "source_url": url,
                "r2_key": key,
                "content_type": mime,
            }
        )

    def queue_video(pid: str, url: str, idx: int, name_prefix: str = "video") -> None:
        if not url or url.startswith(public_base) or url in seen_sources:
            return
        seen_sources.add(url)
        short_hash = hashlib.md5(url.encode("utf-8")).hexdigest()[:8]
        key = join_r2_key(prefix, "videos", pid, f"{name_prefix}_{idx:02d}_{short_hash}.mp4")
        jobs.append(
            {
                "kind": "product_video",
                "product_id": pid,
                "source_url": url,
                "r2_key": key,
                "content_type": "video/mp4",
            }
        )

    for product in catalog.get("products", []):
        pid = product["id"]

        for idx, url in enumerate(product.get("images", []), start=1):
            queue_image(pid, url, idx)

        for idx, url in enumerate(product.get("videos", []), start=1):
            queue_video(pid, url, idx)

        for v_idx, variant in enumerate(product.get("colorVariants", []), start=1):
            for idx, url in enumerate(variant.get("images", []), start=1):
                queue_image(pid, url, idx, f"var{v_idx:02d}_img")
            for idx, url in enumerate(variant.get("videos", []), start=1):
                queue_video(pid, url, idx, f"var{v_idx:02d}_vid")

    for review in catalog.get("reviews", []):
        pid = review["productId"]
        rid = review["id"]
        for idx, url in enumerate(review.get("images", []), start=1):
            if not url or url.startswith(public_base) or url in seen_sources:
                continue
            seen_sources.add(url)
            short_hash = hashlib.md5(url.encode("utf-8")).hexdigest()[:8]
            ext, mime = guess_image_ext(url, None)
            key = join_r2_key(prefix, "reviews", pid, f"{rid}_{idx:02d}_{short_hash}.{ext}")
            jobs.append(
                {
                    "kind": "review_image",
                    "product_id": pid,
                    "source_url": url,
                    "r2_key": key,
                    "content_type": mime,
                }
            )

        for idx, url in enumerate(review.get("videos", []), start=1):
            if not url or url.startswith(public_base) or url in seen_sources:
                continue
            seen_sources.add(url)
            short_hash = hashlib.md5(url.encode("utf-8")).hexdigest()[:8]
            key = join_r2_key(prefix, "reviews", pid, f"{rid}_vid_{idx:02d}_{short_hash}.mp4")
            jobs.append(
                {
                    "kind": "review_video",
                    "product_id": pid,
                    "source_url": url,
                    "r2_key": key,
                    "content_type": "video/mp4",
                }
            )

    return jobs


def r2_object_exists(s3_client: Any, bucket: str, key: str) -> int | None:
    """Return existing object size in bytes if present in R2, else None."""
    try:
        head = s3_client.head_object(Bucket=bucket, Key=key)
        return int(head.get("ContentLength", 0))
    except ClientError:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Upload B Kart catalog media to Cloudflare R2")
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG_PATH, help="Path to ready-catalog.json")
    parser.add_argument("--workers", type=int, default=6, help="Parallel upload workers (default: 6)")
    parser.add_argument("--dry-run", action="store_true", help="Preview upload plan without touching R2 or JSON")
    parser.add_argument("--force", action="store_true", help="Re-upload even if file already exists in R2")
    parser.add_argument("--push-firebase", action="store_true", help="Sync updated catalog JSON (products + reviews) into Firebase after upload")
    args = parser.parse_args()

    if not args.catalog.exists():
        console.print(f"[red]Catalog file not found:[/red] {args.catalog}")
        return 1

    cfg = require_r2_config()
    catalog = json.loads(args.catalog.read_text(encoding="utf-8"))
    jobs = build_media_jobs(catalog, cfg["prefix"], cfg["public_url"])

    prod_img_count = sum(1 for j in jobs if j["kind"] == "product_image")
    prod_vid_count = sum(1 for j in jobs if j["kind"] == "product_video")
    rev_img_count = sum(1 for j in jobs if j["kind"] == "review_image")
    rev_vid_count = sum(1 for j in jobs if j["kind"] == "review_video")

    prefix_label = f"{cfg['prefix']}/" if cfg["prefix"] else "(bucket root: products/, videos/, reviews/)"
    url_preview = f"{cfg['public_url']}/{cfg['prefix']}/..." if cfg["prefix"] else f"{cfg['public_url']}/..."
    console.print(
        Panel.fit(
            f"[bold yellow]B Kart -> Cloudflare R2 Media Uploader[/bold yellow]\n"
            f"Bucket: [cyan]{cfg['bucket']}[/cyan]\n"
            f"Target Path: [green]{prefix_label}[/green]\n"
            f"Public Base URL: [blue]{url_preview}[/blue]\n"
            f"Queue: [bold]{len(jobs)}[/bold] files "
            f"(Product Imgs: {prod_img_count}, Product Videos: {prod_vid_count}, "
            f"Review Imgs: {rev_img_count}, Review Videos: {rev_vid_count})",
            border_style="yellow",
        )
    )

    if args.dry_run:
        console.print("[cyan][DRY RUN][/cyan] First 8 planned R2 keys:")
        for sample in jobs[:8]:
            console.print(f"  • [{sample['kind']}] {sample['r2_key']}")
        console.print("[green]Dry run verified successfully. Run without --dry-run to upload.[/green]")
        return 0

    if not jobs:
        console.print("[green]All media URLs in catalog already point to R2. Nothing to upload![/green]")
        return 0

    thread_local = threading.local()

    def get_clients() -> tuple[Any, requests.Session]:
        if not hasattr(thread_local, "s3"):
            thread_local.s3 = boto3.client(
                "s3",
                endpoint_url=cfg["endpoint"],
                aws_access_key_id=cfg["access_key"],
                aws_secret_access_key=cfg["secret_key"],
                region_name="auto",
            )
            thread_local.http = create_http_session()
        return thread_local.s3, thread_local.http

    url_map: dict[str, str] = {}
    failures: list[dict[str, str]] = []
    uploaded_bytes = 0
    uploaded_count = 0
    skipped_count = 0

    def process_job(index: int, job: dict[str, str]) -> tuple[str, str, int, str]:
        s3, http = get_clients()
        key = job["r2_key"]
        src = job["source_url"]
        public_url = f"{cfg['public_url']}/{key}"

        if not args.force:
            existing_len = r2_object_exists(s3, cfg["bucket"], key)
            if existing_len is not None and existing_len > 0:
                return ("SKIP", key, existing_len, public_url)

        if src.endswith(".m3u8") or ".m3u8" in src:
            payload = download_hls_as_mp4(http, src)
            content_type = "video/mp4"
        else:
            payload, resp_ct = download_bytes_with_retry(http, src)
            _, content_type = guess_image_ext(src, resp_ct)
            if job["kind"].endswith("video") and resp_ct:
                content_type = resp_ct.split(";")[0].strip()

        s3.put_object(
            Bucket=cfg["bucket"],
            Key=key,
            Body=payload,
            ContentType=content_type,
            CacheControl="public, max-age=31536000, immutable",
        )
        return ("UP", key, len(payload), public_url)

    started = time.time()
    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(bar_width=32),
        MofNCompleteColumn(),
        TimeElapsedColumn(),
        console=console,
    ) as progress:
        task_id = progress.add_task("[bold cyan]Uploading to R2...", total=len(jobs))
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            future_map = {
                pool.submit(process_job, idx, job): (idx, job)
                for idx, job in enumerate(jobs, start=1)
            }
            for future in as_completed(future_map):
                idx, job = future_map[future]
                try:
                    status, key, size_bytes, public_url = future.result()
                    url_map[job["source_url"]] = public_url
                    if status == "SKIP":
                        skipped_count += 1
                    else:
                        uploaded_count += 1
                        uploaded_bytes += size_bytes
                    kb = size_bytes / 1024
                    tag = "[dim]SKIP[/dim]" if status == "SKIP" else "[green]OK[/green]"
                    progress.console.print(f"[{idx:03d}/{len(jobs):03d}] {tag} {key} ({kb:.1f} KB)")
                except Exception as exc:
                    failures.append(
                        {
                            "kind": job["kind"],
                            "product_id": job["product_id"],
                            "source_url": job["source_url"],
                            "r2_key": job["r2_key"],
                            "error": str(exc),
                        }
                    )
                    progress.console.print(
                        f"[{idx:03d}/{len(jobs):03d}] [red]FAIL[/red] {job['r2_key']} -> {exc}"
                    )
                progress.advance(task_id, 1)

    elapsed = time.time() - started

    # Backup original JSON before rewriting URLs
    backup_path = args.catalog.with_name(f"{args.catalog.stem}.backup.json")
    if not backup_path.exists():
        shutil.copy2(args.catalog, backup_path)

    replaced_count = 0

    def rewrite_list(urls: list[str]) -> list[str]:
        nonlocal replaced_count
        out_urls: list[str] = []
        for u in urls:
            if u in url_map:
                out_urls.append(url_map[u])
                replaced_count += 1
            else:
                out_urls.append(u)
        return out_urls

    for product in catalog.get("products", []):
        product["images"] = rewrite_list(product.get("images", []))
        product["videos"] = rewrite_list(product.get("videos", []))
        for variant in product.get("colorVariants", []):
            if "images" in variant:
                variant["images"] = rewrite_list(variant.get("images", []))
            if "videos" in variant:
                variant["videos"] = rewrite_list(variant.get("videos", []))

    for review in catalog.get("reviews", []):
        review["images"] = rewrite_list(review.get("images", []))
        review["videos"] = rewrite_list(review.get("videos", []))

    catalog["r2MediaPrefix"] = cfg["prefix"]
    catalog["r2PublicBaseUrl"] = cfg["public_url"]
    catalog["r2SyncedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    args.catalog.write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")

    manifest = {
        "bucket": cfg["bucket"],
        "prefix": cfg["prefix"],
        "publicBaseUrl": cfg["public_url"],
        "uploadedCount": uploaded_count,
        "skippedCount": skipped_count,
        "failedCount": len(failures),
        "uploadedMB": round(uploaded_bytes / (1024 * 1024), 2),
        "elapsedSeconds": round(elapsed, 2),
        "urlMap": url_map,
        "failures": failures,
    }
    DEFAULT_MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    table = Table(title="R2 Upload Summary")
    table.add_column("Metric", style="cyan")
    table.add_column("Value", style="bold green")
    table.add_row("Uploaded New Files", str(uploaded_count))
    table.add_row("Skipped (Already in R2)", str(skipped_count))
    table.add_row("Failed", f"[red]{len(failures)}[/red]" if failures else "0")
    table.add_row("Total Data Transferred", f"{uploaded_bytes / (1024 * 1024):.2f} MB")
    table.add_row("JSON Links Replaced", str(replaced_count))
    table.add_row("Time Taken", f"{elapsed:.1f} s")
    table.add_row("Updated Catalog", str(args.catalog))
    table.add_row("Upload Manifest", str(DEFAULT_MANIFEST_PATH))
    console.print(table)

    if args.push_firebase and not failures:
        console.print("[bold cyan]Syncing products and reviews to Firebase...[/bold cyan]")
        npx_bin = shutil.which("npx") or "npx"
        subprocess.run(
            [npx_bin, "tsx", "scripts/sync_catalog_to_firebase.ts", "--catalog", str(args.catalog)],
            cwd=str(BACKEND_DIR),
            check=True,
        )

    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
