// Removes pictures from the S3 bucket once nothing in the app uses them.
//
// Call it AFTER the record has been saved or deleted, and await it: on Vercel the
// function can be stopped as soon as the reply is sent, so a delete started without
// waiting may never reach S3.
//
// A picture is only deleted when no product, category, hero banner, store logo,
// staff photo or asset still points at it. That keeps pictures that are shared
// (a pack and its "(Unit)" product use the same ones) and pictures a request left
// out by accident.

import Product from "@/models/Product";
import Category from "@/models/Category";
import Hero from "@/models/Hero";
import Store from "@/models/Store";
import Staff from "@/models/Staff";
import Asset from "@/models/Asset";
import {
  getS3Config,
  getS3PublicUrl,
  createS3Client,
  deleteS3Object,
  extractS3KeyFromUrl,
  UPLOAD_KEY,
} from "@/lib/s3";

const NOTHING = Object.freeze({ deleted: 0, kept: 0, failed: 0 });

// Picture addresses from strings, { full, thumb } entries, or lists of either.
export function imageUrlsOf(...items) {
  const urls = new Set();
  const add = (item) => {
    if (!item) return;
    if (Array.isArray(item)) return item.forEach(add);
    if (typeof item === "string") {
      if (item.trim()) urls.add(item.trim());
      return;
    }
    if (typeof item === "object") {
      add(item.full);
      add(item.thumb);
    }
  };
  items.forEach(add);
  return [...urls];
}

// Pictures in `before` that are not in `after`.
export function removedImageUrls(before, after) {
  const kept = new Set(imageUrlsOf(after));
  return imageUrlsOf(before).filter((url) => !kept.has(url));
}

// Every address in `urls` that some saved record still uses.
async function urlsStillUsed(urls) {
  const any = { $in: urls };
  const [products, categories, heroes, stores, staff, assets] = await Promise.all([
    Product.find({ $or: [{ "images.full": any }, { "images.thumb": any }] }).select("images").lean(),
    Category.find({ $or: [{ "images.full": any }, { "images.thumb": any }] }).select("images").lean(),
    Hero.find({
      $or: [{ "image.full": any }, { "image.thumb": any }, { "bgImage.full": any }, { "bgImage.thumb": any }],
    }).select("image bgImage").lean(),
    Store.find({ logo: any }).select("logo").lean(),
    Staff.find({ $or: [{ photo: any }, { "onboardingData.photo": any }, { "guarantor.photo": any }] })
      .select("photo onboardingData.photo guarantor.photo")
      .lean(),
    Asset.find({ $or: [{ image: any }, { images: any }] }).select("image images").lean(),
  ]);

  return new Set(
    imageUrlsOf(
      products.map((p) => p.images),
      categories.map((c) => c.images),
      heroes.map((h) => [h.image, h.bgImage]),
      stores.map((s) => s.logo),
      staff.map((s) => [s.photo, s.onboardingData?.photo, s.guarantor?.photo]),
      assets.map((a) => [a.image, a.images])
    )
  );
}

/**
 * Delete the given pictures from S3 unless something still uses them.
 * The full picture and its thumbnail go together, so a field that only saved the
 * full address (store logo, asset photo) does not leave the thumbnail behind.
 *
 * options.uploadsOnly: only touch files named the way the upload route names them.
 * Returns { deleted, kept, failed } counted in pictures. Never throws.
 */
export async function removeImagesIfUnused(items, { uploadsOnly = false, label = "Images" } = {}) {
  try {
    const urls = imageUrlsOf(items);
    if (urls.length === 0) return { ...NOTHING };

    const { config, missing } = getS3Config();
    if (missing.length > 0) {
      console.warn(`[S3] ${label}: pictures not deleted, settings missing: ${missing.join(", ")}`);
      return { ...NOTHING, failed: urls.length };
    }

    // One group per picture: its keys in the bucket and every address it can have.
    const groups = new Map();
    for (const url of urls) {
      const key = extractS3KeyFromUrl(url, config);
      if (!key) continue; // not in this bucket
      const match = key.match(UPLOAD_KEY);
      if (uploadsOnly && !match) continue;

      const id = match ? match[1] : key;
      const group = groups.get(id) || { keys: new Set(), urls: new Set() };
      if (match) {
        group.keys.add(`${match[1]}.webp`);
        group.keys.add(`${match[1]}_thumb.webp`);
      } else {
        group.keys.add(key);
      }
      group.urls.add(url);
      groups.set(id, group);
    }
    if (groups.size === 0) return { ...NOTHING };

    for (const group of groups.values()) {
      for (const key of group.keys) group.urls.add(getS3PublicUrl(config, key));
    }

    const used = await urlsStillUsed([...groups.values()].flatMap((g) => [...g.urls]));
    const unused = [...groups.values()].filter((g) => ![...g.urls].some((url) => used.has(url)));
    const kept = groups.size - unused.length;
    if (unused.length === 0) return { ...NOTHING, kept };

    const client = createS3Client(config);
    const results = await Promise.all(
      unused.map(async (group) => {
        const done = await Promise.all(
          [...group.keys].map((key) => deleteS3Object(client, config.bucketName, key))
        );
        return done.every(Boolean);
      })
    );

    const deleted = results.filter(Boolean).length;
    const failed = results.length - deleted;
    if (failed > 0) {
      console.error(
        `[S3] ${label}: ${failed} of ${results.length} picture(s) could not be deleted. ` +
          "Check the reason above; AccessDenied means the AWS key needs the s3:DeleteObject permission."
      );
    }
    if (deleted > 0) console.log(`[S3] ${label}: deleted ${deleted} picture(s), kept ${kept} still in use`);
    return { deleted, kept, failed };
  } catch (err) {
    console.error(`[S3] ${label}: picture clean-up failed:`, err.message);
    return { ...NOTHING, failed: 1 };
  }
}
