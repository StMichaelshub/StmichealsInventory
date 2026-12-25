import { S3Client, DeleteObjectCommand } from "@aws-sdk/client-s3";

export function getS3Config() {
  const config = {
    bucketName: String(process.env.S3_BUCKET_NAME || "").trim(),
    region: String(process.env.S3_REGION || "").trim(),
    accessKeyId: String(process.env.S3_ACCESS_KEY || "").trim(),
    secretAccessKey: String(process.env.S3_SECRET_ACCESS_KEY || "").trim(),
    publicBaseUrl: String(process.env.S3_PUBLIC_BASE_URL || "").trim().replace(/\/$/, ""),
  };

  const missing = [
    ["S3_BUCKET_NAME", config.bucketName],
    ["S3_REGION", config.region],
    ["S3_ACCESS_KEY", config.accessKeyId],
    ["S3_SECRET_ACCESS_KEY", config.secretAccessKey],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);

  return { config, missing };
}

export function getS3PublicUrl({ bucketName, region, publicBaseUrl }, key) {
  const encodedKey = encodeURIComponent(key);
  if (publicBaseUrl) return `${publicBaseUrl}/${encodedKey}`;
  return `https://${bucketName}.s3.${region}.amazonaws.com/${encodedKey}`;
}

export function createS3Client(s3Config) {
  return new S3Client({
    region: s3Config.region,
    credentials: {
      accessKeyId: s3Config.accessKeyId,
      secretAccessKey: s3Config.secretAccessKey,
    },
  });
}

// The upload route saves every picture twice: "<number>.webp" and "<number>_thumb.webp".
export const UPLOAD_KEY = /^(\d+)(_thumb)?\.webp$/;

/**
 * The object key for an address in this app's bucket, or null when the address
 * points somewhere else (another bucket, another website, a preview in the browser).
 * Handles:
 *   https://bucket.s3.region.amazonaws.com/key
 *   https://bucket.s3.amazonaws.com/key
 *   https://s3.region.amazonaws.com/bucket/key
 *   S3_PUBLIC_BASE_URL/key
 */
export function extractS3KeyFromUrl(url, config) {
  if (!url || typeof url !== "string" || !config?.bucketName) return null;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  let path = parsed.pathname;
  const host = parsed.hostname.toLowerCase();
  const bucket = config.bucketName.toLowerCase();
  const region = String(config.region || "").toLowerCase();
  const base = config.publicBaseUrl ? new URL(config.publicBaseUrl) : null;
  const basePath = base ? base.pathname.replace(/\/$/, "") : "";

  if (base && host === base.hostname.toLowerCase() && path.startsWith(`${basePath}/`)) {
    path = path.slice(basePath.length);
  } else if (
    host === `${bucket}.s3.${region}.amazonaws.com` ||
    host === `${bucket}.s3-${region}.amazonaws.com` ||
    host === `${bucket}.s3.amazonaws.com`
  ) {
    // virtual-hosted address: the whole path is the key
  } else if (
    (host === `s3.${region}.amazonaws.com` || host === "s3.amazonaws.com") &&
    path.startsWith(`/${config.bucketName}/`)
  ) {
    path = path.slice(config.bucketName.length + 1);
  } else {
    return null;
  }

  let key;
  try {
    key = decodeURIComponent(path.replace(/^\//, ""));
  } catch {
    return null;
  }
  return key || null;
}

/**
 * Delete a single S3 object by key.
 * Returns true if deleted (S3 also answers yes for a key that was already gone),
 * false on an error such as the AWS key not being allowed to delete.
 */
export async function deleteS3Object(client, bucketName, key) {
  if (!key) return false;

  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: bucketName,
        Key: key,
      })
    );
    return true;
  } catch (err) {
    console.error(`[S3] Failed to delete key "${key}": ${err.name || "Error"}: ${err.message}`);
    return false;
  }
}
