import { randomInt } from "crypto";
import multiparty from "multiparty";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isStaff } from "@/lib/auth-middleware";
import { getS3Config, getS3PublicUrl, createS3Client } from "@/lib/s3";
import { removeImagesIfUnused } from "@/lib/imageCleanup";

const FULL_IMAGE_WIDTH = 1000;
const THUMB_IMAGE_WIDTH = 320;
const FULL_IMAGE_QUALITY = 76;
const THUMB_IMAGE_QUALITY = 64;
const IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const MAX_DISCARD_BODY = 64 * 1024;
const MAX_DISCARD_URLS = 100;

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_DISCARD_BODY) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    return null;
  }
}

// A picture uploaded on a form and then removed before the form was saved.
// Only pictures this route made, and only when no saved record uses them, so a
// picture that is still on a saved product stays until that product is saved.
async function discardUploads(req, res) {
  const body = await readJsonBody(req);
  const urls = Array.isArray(body?.urls) ? body.urls.filter((u) => typeof u === "string") : null;
  if (!urls || urls.length > MAX_DISCARD_URLS) {
    return res.status(400).json({ error: "Send the picture addresses as { urls: [...] }" });
  }
  const result = await removeImagesIfUnused(urls, { uploadsOnly: true, label: "Unsaved upload" });
  return res.status(200).json(result);
}

function createOptimizedImageBuffer(filePath, width, quality) {
  return sharp(filePath, { animated: false })
    .rotate()
    .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
    .webp({ quality, effort: 5, smartSubsample: true })
    .toBuffer();
}

export default async function ImageHandler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!isStaff(req)) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }

  if (req.method === "DELETE") {
    try {
      await mongooseConnect();
      return await discardUploads(req, res);
    } catch (err) {
      console.error("Error discarding upload:", err);
      return res.status(500).json({ error: "Could not remove the picture" });
    }
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST", "DELETE"]);
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { config: s3Config, missing } = getS3Config();
    if (missing.length > 0) {
      return res.status(500).json({
        error: "S3 upload configuration is incomplete",
        missing,
      });
    }

    await mongooseConnect();

    const form = new multiparty.Form();
    const { fields, files } = await new Promise((resolve, reject) => {
      form.parse(req, (error, fields, files) => (error ? reject(error) : resolve({ fields, files })));
    });

    const client = createS3Client(s3Config);

    const links = [];
    const failedUploads = [];
    const uploadedFiles = Array.isArray(files.file) ? files.file : files.file ? [files.file] : [];

    if (uploadedFiles.length === 0) {
      return res.status(400).json({ error: "No image file uploaded" });
    }

    // Process all files in parallel
    await Promise.all(
      uploadedFiles.map(async (file) => {
        // Digits only (the clean-up recognises "<digits>.webp"); the random part keeps
        // pictures uploaded in the same moment from overwriting each other.
        const timestamp = `${Date.now()}${String(randomInt(1000000)).padStart(6, "0")}`;

        try {
          // Create full and thumb buffers in parallel
          const [fullBuffer, thumbBuffer] = await Promise.all([
            createOptimizedImageBuffer(file.path, FULL_IMAGE_WIDTH, FULL_IMAGE_QUALITY),
            createOptimizedImageBuffer(file.path, THUMB_IMAGE_WIDTH, THUMB_IMAGE_QUALITY),
          ]);

          const ext = "webp";
          const fullKey = `${timestamp}.${ext}`;
          const thumbKey = `${timestamp}_thumb.${ext}`;
          const contentType = "image/webp";

          // Upload both buffers in parallel
          await Promise.all([
            client.send(
              new PutObjectCommand({
                Bucket: s3Config.bucketName,
                Key: fullKey,
                Body: fullBuffer,
                ACL: "public-read",
                ContentType: contentType,
                CacheControl: IMAGE_CACHE_CONTROL,
              })
            ),
            client.send(
              new PutObjectCommand({
                Bucket: s3Config.bucketName,
                Key: thumbKey,
                Body: thumbBuffer,
                ACL: "public-read",
                ContentType: contentType,
                CacheControl: IMAGE_CACHE_CONTROL,
              })
            ),
          ]);

          links.push({
            full: getS3PublicUrl(s3Config, fullKey),
            thumb: getS3PublicUrl(s3Config, thumbKey),
          });
        } catch (err) {
          console.error("Upload failed for file:", file.originalFilename, err);
          failedUploads.push(file.originalFilename);
        }
      })
    );

    res.status(200).json({
      message: "Upload finished",
      links,
      failedUploads: failedUploads.length ? failedUploads : null,
      fields,
    });
  } catch (err) {
    console.error("Error during file upload:", err);
    res.status(500).json({ error: "File upload failed" });
  }
}

export const config = {
  api: { bodyParser: false },
};

