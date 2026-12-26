import crypto from "node:crypto";

export interface R2Config {
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucketName: string;
  publicUrl: string;
  folderPrefix: string;
}

export function getR2Config(): R2Config | null {
  const accessKeyId = (process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || "").trim();
  const endpoint = (process.env.CLOUDFLARE_R2_ENDPOINT || "").trim().replace(/\/+$/, "");
  const bucketName = (process.env.CLOUDFLARE_R2_BUCKET_NAME || "").trim();
  const publicUrl = (process.env.CLOUDFLARE_R2_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  const folderPrefix = (process.env.R2_FOLDER_PREFIX || "").trim().replace(/^\/+|\/+$/g, "");

  if (!accessKeyId || !secretAccessKey || !endpoint || !bucketName || !publicUrl) {
    return null;
  }
  return {
    accessKeyId,
    secretAccessKey,
    endpoint,
    bucketName,
    publicUrl,
    folderPrefix,
  };
}

export function isR2Configured(): boolean {
  return getR2Config() !== null;
}

export function joinR2Key(...parts: string[]): string {
  return parts
    .map((p) => String(p || "").replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function encodeR2PathSegment(seg: string): string {
  return encodeURIComponent(seg).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function signR2Request(
  cfg: R2Config,
  method: "HEAD" | "PUT",
  objectKey: string,
  payload: Buffer,
  contentType?: string
): { url: string; headers: Record<string, string> } {
  const endpointUrl = new URL(cfg.endpoint);
  const cleanKey = objectKey.replace(/^\/+/, "");
  const encodedKey = cleanKey.split("/").map(encodeR2PathSegment).join("/");
  const canonicalUri = `/${encodeR2PathSegment(cfg.bucketName)}/${encodedKey}`;
  const fullUrl = `${endpointUrl.origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";

  const payloadHash = sha256Hex(payload);
  const headersMap: Record<string, string> = {
    host: endpointUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (contentType && method === "PUT") {
    headersMap["content-type"] = contentType;
  }

  const sortedHeaderNames = Object.keys(headersMap).sort();
  const canonicalHeaders = sortedHeaderNames
    .map((k) => `${k}:${headersMap[k]}\n`)
    .join("");
  const signedHeaders = sortedHeaderNames.join(";");

  const canonicalRequest = [
    method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authorization,
  };
  if (contentType && method === "PUT") {
    outHeaders["Content-Type"] = contentType;
    outHeaders["Cache-Control"] = "public, max-age=31536000, immutable";
  }

  return { url: fullUrl, headers: outHeaders };
}

async function r2HeadExists(cfg: R2Config, key: string): Promise<boolean> {
  try {
    const { url, headers } = signR2Request(cfg, "HEAD", key, Buffer.alloc(0));
    const resp = await fetch(url, {
      method: "HEAD",
      headers,
      signal: AbortSignal.timeout(10000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function r2PutObject(
  cfg: R2Config,
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  const { url, headers } = signR2Request(cfg, "PUT", key, body, contentType);
  const resp = await fetch(url, {
    method: "PUT",
    headers,
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`R2 PUT ${resp.status}: ${errText.slice(0, 180)}`);
  }
  return `${cfg.publicUrl}/${key.replace(/^\/+/, "")}`;
}

export function guessMediaExtAndMime(
  sourceUrl: string,
  headerContentType: string | null,
  fallbackKind: "image" | "video"
): { ext: string; mime: string } {
  const ct = (headerContentType || "").split(";")[0].trim().toLowerCase();
  const imgMap: Record<string, { ext: string; mime: string }> = {
    "image/jpeg": { ext: "jpg", mime: "image/jpeg" },
    "image/jpg": { ext: "jpg", mime: "image/jpeg" },
    "image/png": { ext: "png", mime: "image/png" },
    "image/webp": { ext: "webp", mime: "image/webp" },
    "image/avif": { ext: "avif", mime: "image/avif" },
    "image/gif": { ext: "gif", mime: "image/gif" },
  };
  if (imgMap[ct]) return imgMap[ct];

  if (fallbackKind === "video" || ct.startsWith("video/")) {
    return {
      ext: ct.includes("webm") ? "webm" : "mp4",
      mime: ct.startsWith("video/") ? ct : "video/mp4",
    };
  }

  let pathname = "";
  try {
    pathname = new URL(sourceUrl).pathname.toLowerCase();
  } catch {
    pathname = sourceUrl.toLowerCase();
  }
  for (const ext of ["jpeg", "jpg", "png", "webp", "avif", "gif"]) {
    if (pathname.endsWith(`.${ext}`)) {
      const norm = ext === "jpeg" ? "jpg" : ext;
      return {
        ext: norm,
        mime: `image/${norm === "jpg" ? "jpeg" : norm}`,
      };
    }
  }
  return { ext: "jpg", mime: "image/jpeg" };
}

const BROWSER_MEDIA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "en-IN,en;q=0.9",
};

async function fetchBytesWithRetry(
  url: string,
  timeoutMs = 20000
): Promise<{ buf: Buffer; contentType: string }> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: BROWSER_MEDIA_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const arr = await resp.arrayBuffer();
      return {
        buf: Buffer.from(arr),
        contentType: resp.headers.get("content-type") || "",
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr ?? new Error("Failed to download media");
}

async function downloadHlsAsMp4Buffer(masterUrl: string): Promise<Buffer> {
  const { buf: masterBuf } = await fetchBytesWithRetry(masterUrl);
  const masterLines = masterBuf
    .toString("utf8")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  let bestBw = -1;
  let variantUrl = masterUrl;
  for (let i = 0; i < masterLines.length; i++) {
    const line = masterLines[i];
    if (line.startsWith("#EXT-X-STREAM-INF") && i + 1 < masterLines.length) {
      const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
      const bw = bwMatch ? Number(bwMatch[1]) : 0;
      const nextLine = masterLines[i + 1];
      if (!nextLine.startsWith("#") && bw >= bestBw) {
        bestBw = bw;
        variantUrl = new URL(nextLine, masterUrl).toString();
      }
    }
  }

  const { buf: playlistBuf } = await fetchBytesWithRetry(variantUrl);
  const playlistLines = playlistBuf
    .toString("utf8")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  let initUri: string | null = null;
  const segUris: string[] = [];
  for (const line of playlistLines) {
    if (line.startsWith("#EXT-X-MAP:") && line.includes('URI="')) {
      const rawUri = line.split('URI="')[1].split('"')[0];
      initUri = new URL(rawUri, variantUrl).toString();
    } else if (!line.startsWith("#")) {
      segUris.push(new URL(line, variantUrl).toString());
    }
  }

  if (segUris.length === 0) {
    throw new Error("Empty HLS playlist");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

  if (initUri) {
    const { buf } = await fetchBytesWithRetry(initUri);
    chunks.push(buf);
    totalBytes += buf.length;
  }

  for (const segUrl of segUris) {
    const { buf } = await fetchBytesWithRetry(segUrl);
    totalBytes += buf.length;
    if (totalBytes > MAX_VIDEO_BYTES) {
      throw new Error("Video exceeded 25MB safety limit");
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks);
}

export async function uploadRemoteMediaToR2(options: {
  sourceUrl: string;
  folder: string;
  filePrefix: string;
  kind: "image" | "video";
}): Promise<{ url: string; uploaded: boolean; skipped: boolean }> {
  const src = String(options.sourceUrl || "").trim();
  if (!src) {
    return { url: src, uploaded: false, skipped: true };
  }

  const cfg = getR2Config();
  if (!cfg) {
    return { url: src, uploaded: false, skipped: true };
  }

  if (src.startsWith(cfg.publicUrl)) {
    return { url: src, uploaded: false, skipped: true };
  }

  const shortHash = crypto.createHash("sha1").update(src).digest("hex").slice(0, 10);

  let payload: Buffer;
  let ext: string;
  let mime: string;

  if (options.kind === "video" && src.toLowerCase().includes(".m3u8")) {
    payload = await downloadHlsAsMp4Buffer(src);
    ext = "mp4";
    mime = "video/mp4";
  } else {
    const downloaded = await fetchBytesWithRetry(src);
    payload = downloaded.buf;
    const guessed = guessMediaExtAndMime(src, downloaded.contentType, options.kind);
    ext = guessed.ext;
    mime = guessed.mime;
  }

  const key = joinR2Key(
    cfg.folderPrefix,
    options.folder,
    `${options.filePrefix}_${shortHash}.${ext}`
  );
  const publicUrl = `${cfg.publicUrl}/${key}`;

  if (await r2HeadExists(cfg, key)) {
    return { url: publicUrl, uploaded: false, skipped: true };
  }

  await r2PutObject(cfg, key, payload, mime);
  return { url: publicUrl, uploaded: true, skipped: false };
}
