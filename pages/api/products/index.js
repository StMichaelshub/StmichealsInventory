import { mongooseConnect, withRetry } from "@/lib/mongodb";
import Product from "@/models/Product";
import { Category } from "@/models/Category";
import Store from "@/models/Store";
import { isUnitOfPack, loadStockRules, locationIdOf, placesOf, stockChange } from "@/lib/locationStock";
import { authMiddleware, isAdmin, isStaff } from "@/lib/auth-middleware";
import { syncVendorAssignmentsForProduct } from "@/lib/vendorProductSync";
import { removeImagesIfUnused, removedImageUrls } from "@/lib/imageCleanup";
import {
  sanitizeMultilineText,
  sanitizePlainText,
  sanitizeProperties,
  sanitizeStringArray,
} from "@/lib/textSanitizers";

const ROOM_PRODUCT_TYPE = "room";
const STANDARD_PRODUCT_TYPE = "standard";
const ROOM_STATUS_AVAILABLE = "available";
const ROOM_STATUS_RESERVED = "reserved";
const ROOM_STATUS_OCCUPIED = "occupied";

// Prices and stock must be current: the browser may keep a copy but asks every time whether it changed.
// (It used to be allowed to show a copy up to five minutes old, even after pressing Refresh.)
const ALWAYS_CHECK = "private, no-cache";

let lastRoomSyncAt = 0;
const ROOM_SYNC_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Fills in, in-place, what is worked out rather than saved:
 * - the quantity of a single sold out of a pack: its pack's quantity × units per pack;
 * - places: each product's stock and price at every location, by location id.
 */
async function addStockFigures(products) {
  const rules = await loadStockRules(Store);
  const children = products.filter(isUnitOfPack);
  const parents = children.length
    ? await Product.find({ _id: { $in: [...new Set(children.map((p) => String(p.parentProduct)))] } })
        .select("_id quantity stockByLocation qtyPerPack")
        .lean()
    : [];
  const parentMap = new Map(parents.map((p) => [String(p._id), p]));

  for (const product of products) {
    const parent = isUnitOfPack(product) ? parentMap.get(String(product.parentProduct)) : null;
    if (parent && parent.qtyPerPack > 0) product.quantity = parent.quantity * parent.qtyPerPack;
    if (product.productType !== ROOM_PRODUCT_TYPE) product.places = placesOf(product, parent, rules);
  }
}

/** A price typed in a form: nothing, or zero, means there is none. */
const optionalPrice = (value) => (Number(value) > 0 ? Math.round(Number(value) * 100) / 100 : null);

/** What the Hotel charges for one unit out of a pack: its own price, else its share of the pack's. */
function unitHotelPrice(pack) {
  const own = optionalPrice(pack.childHotelPrice);
  return own || optionalPrice((Number(pack.hotelPrice) || 0) / (Number(pack.qtyPerPack) || 1));
}

/** Stock typed in a form, [{ locationId, quantity | from, to }], as one change to the product. */
function stockChangesOf(entries, rules, amountOf) {
  const total = {};
  for (const entry of Array.isArray(entries) ? entries : []) {
    const amount = amountOf(entry);
    if (!Number.isFinite(amount)) return null;
    if (!amount) continue;
    for (const [field, value] of Object.entries(stockChange(rules, locationIdOf(rules, entry.locationId), amount))) {
      total[field] = (total[field] || 0) + value;
    }
  }
  return total;
}

/* =====================
   AUTO-DISABLE EXPIRED PROMOTIONS
===================== */
async function disableExpiredPromotions() {
  const now = new Date();

  await Product.updateMany(
    {
      isPromotion: true,
      promoEnd: { $lt: now },
    },
    {
      $set: {
        isPromotion: false,
        promoPrice: null,
        promoStart: null,
        promoEnd: null,
      },
    }
  );
}

/* =====================
   AUTO-MARK EXPIRED PRODUCTS
===================== */
async function markExpiredProducts() {
  const now = new Date();

  await Product.updateMany(
    {
      expiryDate: { $lt: now },
      isExpired: false,
    },
    {
      $set: { isExpired: true },
    }
  );
}

async function syncRoomCategoryProductFlags(force = false) {
  const now = Date.now();
  if (!force && now - lastRoomSyncAt < ROOM_SYNC_INTERVAL_MS) return;

  const roomCategories = await Category.find({
    name: { $in: [/^room$/i, /^rooms$/i] },
  })
    .select("_id")
    .lean();
  const roomCategoryIds = roomCategories.map((c) => String(c._id));

  await Product.updateMany(
    {
      $or: [
        { category: { $in: roomCategoryIds } },
        { category: { $in: ["room", "rooms", "Room", "Rooms"] } },
      ],
    },
    {
      $set: {
        productType: ROOM_PRODUCT_TYPE,
        isStockManaged: false,
        quantity: 0,
      },
    }
  );
  lastRoomSyncAt = now;
}

function isRoomName(value = "") {
  const normalized = String(value).trim().toLowerCase();
  return normalized === "room" || normalized === "rooms";
}

function normalizeProductType(value) {
  return String(value || STANDARD_PRODUCT_TYPE).trim().toLowerCase() === ROOM_PRODUCT_TYPE
    ? ROOM_PRODUCT_TYPE
    : STANDARD_PRODUCT_TYPE;
}

function normalizeRoomStatus(value) {
  const normalized = String(value || ROOM_STATUS_AVAILABLE).trim().toLowerCase();
  if (normalized === ROOM_STATUS_RESERVED) return ROOM_STATUS_RESERVED;
  if (normalized === ROOM_STATUS_OCCUPIED) return ROOM_STATUS_OCCUPIED;
  return ROOM_STATUS_AVAILABLE;
}

async function resolveProductTypeFromCategory(categoryIdOrName, requestedType) {
  const normalizedRequestedType = normalizeProductType(requestedType);
  if (normalizedRequestedType === ROOM_PRODUCT_TYPE) return ROOM_PRODUCT_TYPE;

  if (!categoryIdOrName) {
    return normalizedRequestedType;
  }

  if (isRoomName(categoryIdOrName)) return ROOM_PRODUCT_TYPE;

  try {
    const category = await Category.findById(categoryIdOrName).select("name").lean();
    if (category && isRoomName(category.name)) return ROOM_PRODUCT_TYPE;
  } catch {
    // Category lookup can fail for non-ObjectId values like "Top Level"
  }

  return normalizedRequestedType;
}

async function resolveStockManagedFromCategory(categoryIdOrName, requestedValue, productType) {
  if (productType === ROOM_PRODUCT_TYPE) return false;

  if (!categoryIdOrName) {
    return typeof requestedValue === "boolean" ? requestedValue : true;
  }
  if (isRoomName(categoryIdOrName)) return false;

  try {
    const category = await Category.findById(categoryIdOrName).select("name isStockManaged").lean();
    if (!category) return typeof requestedValue === "boolean" ? requestedValue : true;
    if (isRoomName(category.name)) return false;
    if (typeof requestedValue === "boolean") return requestedValue;
    if (typeof category.isStockManaged === "boolean") return category.isStockManaged;
  } catch {
    // Category lookup can fail for non-ObjectId values like "Top Level"
  }
  return typeof requestedValue === "boolean" ? requestedValue : true;
}

function applyRoomProductDefaults(payload = {}) {
  const nextPayload = { ...payload };

  if (normalizeProductType(nextPayload.productType) === ROOM_PRODUCT_TYPE) {
    nextPayload.productType = ROOM_PRODUCT_TYPE;
    nextPayload.roomStatus = normalizeRoomStatus(nextPayload.roomStatus);
    nextPayload.isStockManaged = false;
    nextPayload.quantity = 0;
    nextPayload.minStock = 0;
    nextPayload.packType = "unit";
    nextPayload.qtyPerPack = 1;
    nextPayload.childSalePrice = undefined;
    nextPayload.hotelPrice = null;
    nextPayload.childHotelPrice = null;

    if (nextPayload.roomStatus === ROOM_STATUS_AVAILABLE) {
      nextPayload.currentBooking = null;
    }

    return nextPayload;
  }

  nextPayload.productType = STANDARD_PRODUCT_TYPE;
  nextPayload.roomStatus = ROOM_STATUS_AVAILABLE;
  nextPayload.currentBooking = null;
  return nextPayload;
}

function sanitizeProductPayload(payload = {}) {
  const nextPayload = { ...payload };

  if (Object.prototype.hasOwnProperty.call(nextPayload, "name")) {
    nextPayload.name = sanitizePlainText(nextPayload.name);
  }
  if (Object.prototype.hasOwnProperty.call(nextPayload, "description")) {
    nextPayload.description = sanitizeMultilineText(nextPayload.description);
  }
  if (Object.prototype.hasOwnProperty.call(nextPayload, "barcode")) {
    nextPayload.barcode = sanitizePlainText(nextPayload.barcode);
  }
  if (Object.prototype.hasOwnProperty.call(nextPayload, "category")) {
    nextPayload.category = sanitizePlainText(nextPayload.category);
  }
  if (Object.prototype.hasOwnProperty.call(nextPayload, "properties")) {
    nextPayload.properties = sanitizeProperties(nextPayload.properties);
  }
  if (Object.prototype.hasOwnProperty.call(nextPayload, "locations")) {
    nextPayload.locations = sanitizeStringArray(nextPayload.locations);
  }
  for (const field of ["hotelPrice", "childHotelPrice"]) {
    if (Object.prototype.hasOwnProperty.call(nextPayload, field)) nextPayload[field] = optionalPrice(nextPayload[field]);
  }
  // Where stock is only changes through stock moves, never by what a form sends back
  delete nextPayload.stockByLocation;
  delete nextPayload.places;

  return nextPayload;
}

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;

  if (!isStaff(req)) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }

  const { method } = req;
  await mongooseConnect();

  try {
    /* =====================
       GET PRODUCTS
    ===================== */
    if (method === "GET") {
      const {
        id,
        search,
        expired,
        minimal,
        page,
        limit: limitParam,
        archived,
        stockManaged,
        excludeChild,
      } = req.query;

      if (!id && !search) {
        await syncRoomCategoryProductFlags();
      }

      // Skip maintenance tasks for minimal/fast queries
      if (!minimal) {
        await disableExpiredPromotions();
        await markExpiredProducts();
      }

      if (id) {
        // Direct ID lookups return the product regardless of archive status
        // so POs, stock movements, and transactions can always resolve references.
        // Use ?archived=false to explicitly exclude archived products.
        const idFilter = {};
        if (archived === "true") idFilter.isArchived = true;
        else if (archived === "false") idFilter.isArchived = false;
        // else: no archive filter — return product whatever its archive state

        const product = await Product.findOne({ _id: id, ...idFilter });
        if (!product) {
          return res.status(404).json({
            success: false,
            message: "Product not found",
          });
        }
        const found = product.toObject({ flattenMaps: true });
        await addStockFigures([found]);
        return res.json({ success: true, data: found });
      }

      const filter = {};
      if (archived === "true") filter.isArchived = true;
      else if (archived === "false") filter.isArchived = false;
      else filter.isArchived = { $ne: true };

      if (search) {
        // Escape regex special chars so the search is a literal substring match
        const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const searchCondition = {
          $or: [
            { name: { $regex: escaped, $options: "i" } },
            { barcode: { $regex: escaped, $options: "i" } },
          ],
        };

        if (!filter.$and) filter.$and = [];
        filter.$and.push(searchCondition);
      }

      if (expired === "true") filter.isExpired = true;
      if (expired === "false") filter.isExpired = false;
      if (stockManaged === "true") filter.isStockManaged = true;
      if (stockManaged === "false") filter.isStockManaged = false;
      if (excludeChild === "true") {
        // Exclude true derived children (unit from pack), not pack products
        const childCondition = {
          $or: [
            { isChildProduct: { $ne: true } },
            { isChildProduct: true, packType: "pack" },
          ],
        };
        if (!filter.$and) filter.$and = [];
        filter.$and.push(childCondition);
      }

      // Minimal mode for stock management - only essential fields
      if (minimal === "true") {
        filter.isStockManaged = true;
        filter.productType = { $ne: ROOM_PRODUCT_TYPE };
        const products = await Product.find(filter)
          .select("name quantity stockByLocation minStock maxStock category barcode costPrice salePriceIncTax hotelPrice isStockManaged isChildProduct parentProduct packType qtyPerPack childSalePrice productType roomStatus currentBooking locations")
          .sort({ name: 1 })
          .lean();
        await addStockFigures(products);
        res.setHeader("Cache-Control", ALWAYS_CHECK);
        return res.json({ success: true, data: products });
      }

      // Names-only mode for dropdowns - returns all products without pagination
      if (req.query.names === "true") {
        const products = await Product.find(filter)
          .select("name costPrice salePriceIncTax packType qtyPerPack barcode productType roomStatus")
          .sort({ name: 1 })
          .lean();
        res.setHeader("Cache-Control", ALWAYS_CHECK);
        return res.json({ success: true, data: products });
      }

      // Pagination support
      const pageNum = Math.max(1, parseInt(page) || 1);
      const limit = Math.min(200, Math.max(1, parseInt(limitParam) || 100));
      const skip = (pageNum - 1) * limit;

      // Full query with pagination
      const [products, total] = await Promise.all([
        Product.find(filter)
          .select('+expiryDate')
          // The id settles products saved at the same moment, so none is missed between pages
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        Product.countDocuments(filter)
      ]);

      res.setHeader('X-Total-Count', total);
      res.setHeader('X-Page', pageNum);
      res.setHeader('X-Total-Pages', Math.ceil(total / limit));

      await addStockFigures(products);

      res.setHeader("Cache-Control", ALWAYS_CHECK);
      return res.json({ success: true, data: products, total });
    }

    /* =====================
       CREATE PRODUCT
    ===================== */
    if (method === "POST") {
      const body = sanitizeProductPayload(req.body);
      body.isArchived = false;
      body.archivedAt = null;
      body.archivedReason = "";

      body.productType = await resolveProductTypeFromCategory(
        body.category,
        body.productType
      );

      body.isStockManaged = await resolveStockManagedFromCategory(
        body.category,
        body.isStockManaged,
        body.productType
      );
      Object.assign(body, applyRoomProductDefaults(body));
      // The form gives the starting stock of each location
      const starting = stockChangesOf(body.startingStock, await loadStockRules(Store), (entry) => Math.max(0, Number(entry.quantity) || 0));
      delete body.startingStock;
      if (starting?.quantity) {
        body.quantity = starting.quantity;
        const parts = Object.entries(starting).filter(([field]) => field.startsWith("stockByLocation."));
        if (parts.length > 0) body.stockByLocation = Object.fromEntries(parts.map(([field, value]) => [field.split(".")[1], value]));
      }
      if (!body.isStockManaged) {
        body.quantity = 0;
        delete body.stockByLocation;
      }

      if (body.expiryDate) {
        body.expiryDate = new Date(body.expiryDate);
        body.isExpired = body.expiryDate < new Date();
      }

      const product = await Product.create(body);

      await syncVendorAssignmentsForProduct({
        product,
        previousVendorIds: [],
        nextVendorIds: body.vendors || [],
      });

      // Auto-create child product when pack type is selected
      if (body.packType === "pack" && Number(body.qtyPerPack) > 1) {
        const existingChild = await Product.findOne({
          parentProduct: product._id,
          isChildProduct: true,
          packType: { $ne: "pack" },
          isArchived: { $ne: true },
        });
        if (!existingChild) {
          const childCostPrice = (Number(body.costPrice) || 0) / (Number(body.qtyPerPack) || 1);
          const childSalePrice = Number(body.childSalePrice) || (Number(body.salePriceIncTax) || 0) / (Number(body.qtyPerPack) || 1);
          const childQty = (Number(body.quantity) || 0) * (Number(body.qtyPerPack) || 1);
          await Product.create({
            name: `${body.name} (Unit)`,
            description: `${body.description || body.name} - Single unit from pack of ${body.qtyPerPack}`,
            costPrice: Math.round(childCostPrice * 100) / 100,
            taxRate: body.taxRate || 0,
            salePriceIncTax: Math.round(childSalePrice * 100) / 100,
            hotelPrice: unitHotelPrice(body),
            margin: body.margin || 0,
            barcode: body.barcode ? `${body.barcode}-U` : "",
            category: body.category || "Top Level",
            images: body.images || [],
            properties: body.properties || [],
            quantity: childQty,
            isStockManaged: body.isStockManaged !== false,
            minStock: 0,
            packType: "unit",
            qtyPerPack: 1,
            isChildProduct: true,
            parentProduct: product._id,
            vendors: body.vendors || [],
            locations: body.locations || [],
            isArchived: false,
          });
        }
      }

      return res.status(201).json({
        success: true,
        message: "Product created successfully",
        data: product,
      });
    }

    /* =====================
       UPDATE PRODUCT
    ===================== */
    if (method === "PUT") {
      const {
        _id,
        restore,
        isPromotion,
        promoStart,
        promoEnd,
        promoPrice,
        expiryDate,
      } = req.body;

      if (!_id) {
        return res.status(400).json({
          success: false,
          message: "Product ID required",
        });
      }

      const existingProduct = await Product.findById(_id)
        .select("vendors packType qtyPerPack category productType isStockManaged images")
        .lean();

      if (!existingProduct) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      /* 🔒 Promotion Validation */
      if (isPromotion) {
        if (!promoPrice || !promoStart || !promoEnd) {
          return res.status(400).json({
            success: false,
            message: "Promo price, start date, and end date are required",
          });
        }

        if (new Date(promoEnd) <= new Date(promoStart)) {
          return res.status(400).json({
            success: false,
            message: "Promo end date must be after start date",
          });
        }

        const overlap = await Product.findOne({
          _id,
          isPromotion: true,
          promoEnd: { $gte: new Date(promoStart) },
          promoStart: { $lte: new Date(promoEnd) },
        });

        if (overlap) {
          return res.status(400).json({
            success: false,
            message: "Promotion dates overlap with existing promotion",
          });
        }
      }

      const updateData = sanitizeProductPayload(req.body);

      // Stock is never overwritten by an edit form: the form's figure may be minutes
      // old and would undo sales made since. An admin's change arrives as
      // { stockAdjustments: [{ locationId, from, to }] } and is applied as +/- (to - from)
      // at that location. (A form left open from before sends one, stockAdjustment.)
      delete updateData.quantity;
      delete updateData.reservedQuantity;
      delete updateData.stockAdjustment;
      delete updateData.stockAdjustments;
      let stockDelta = {};
      const adjustments = req.body?.stockAdjustments || (req.body?.stockAdjustment ? [req.body.stockAdjustment] : []);
      if (Array.isArray(adjustments) && adjustments.length > 0) {
        if (!isAdmin(req)) {
          return res.status(403).json({ success: false, message: "Only an admin can change stock from the product form." });
        }
        stockDelta = stockChangesOf(adjustments, await loadStockRules(Store), ({ from, to }) => (Number(to) >= 0 ? Number(to) - Number(from) : NaN));
        if (!stockDelta) return res.status(400).json({ success: false, message: "Invalid stock adjustment." });
      }

      updateData.productType = await resolveProductTypeFromCategory(
        Object.prototype.hasOwnProperty.call(updateData, "category")
          ? updateData.category
          : existingProduct.category,
        Object.prototype.hasOwnProperty.call(updateData, "productType")
          ? updateData.productType
          : existingProduct.productType
      );

      if (restore) {
        updateData.isArchived = false;
        updateData.archivedAt = null;
        updateData.archivedReason = "";
      } else if (updateData.isArchived) {
        updateData.archivedAt = updateData.archivedAt || new Date();
      }

      if (
        Object.prototype.hasOwnProperty.call(updateData, "category") ||
        Object.prototype.hasOwnProperty.call(updateData, "isStockManaged") ||
        Object.prototype.hasOwnProperty.call(updateData, "productType")
      ) {
        updateData.isStockManaged = await resolveStockManagedFromCategory(
          Object.prototype.hasOwnProperty.call(updateData, "category")
            ? updateData.category
            : existingProduct.category,
          Object.prototype.hasOwnProperty.call(updateData, "isStockManaged")
            ? updateData.isStockManaged
            : existingProduct.isStockManaged,
          updateData.productType
        );
        Object.assign(updateData, applyRoomProductDefaults(updateData));
        if (!updateData.isStockManaged) {
          updateData.quantity = 0;
          updateData.stockByLocation = {};
        }
      }

      if (promoStart) updateData.promoStart = new Date(promoStart);
      if (promoEnd) updateData.promoEnd = new Date(promoEnd);

      if (expiryDate) {
        updateData.expiryDate = new Date(expiryDate);
        updateData.isExpired = new Date(expiryDate) < new Date();
      }

      const updated = await Product.findByIdAndUpdate(
        _id,
        {
          $set: updateData,
          ...(Object.keys(stockDelta).length > 0 && !Object.prototype.hasOwnProperty.call(updateData, "quantity")
            ? { $inc: stockDelta }
            : {}),
        },
        { new: true }
      );

      if (!updated) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      await syncVendorAssignmentsForProduct({
        product: updated,
        previousVendorIds: existingProduct.vendors || [],
        nextVendorIds: updated.vendors || [],
      });

      // Auto-create/update child product when pack type is set
      if (updated.packType === "pack" && Number(updated.qtyPerPack) > 1) {
        const existingChild = await Product.findOne({
          parentProduct: updated._id,
          isChildProduct: true,
          packType: { $ne: "pack" },
          isArchived: { $ne: true },
        });
        const childCostPrice = (Number(updated.costPrice) || 0) / (Number(updated.qtyPerPack) || 1);
        const childSalePrice = Number(updated.childSalePrice) || (Number(updated.salePriceIncTax) || 0) / (Number(updated.qtyPerPack) || 1);
        if (existingChild) {
          const childQty = (Number(updated.quantity) || 0) * (Number(updated.qtyPerPack) || 1);
          await Product.findByIdAndUpdate(existingChild._id, {
            name: `${updated.name} (Unit)`,
            description: `${updated.description || updated.name} - Single unit from pack of ${updated.qtyPerPack}`,
            costPrice: Math.round(childCostPrice * 100) / 100,
            taxRate: updated.taxRate || 0,
            salePriceIncTax: Math.round(childSalePrice * 100) / 100,
            hotelPrice: unitHotelPrice(updated),
            category: updated.category,
            images: updated.images || [],
            vendors: updated.vendors || [],
            locations: updated.locations || [],
            quantity: childQty,
          });
        } else {
          const previouslyQualifiedForChild =
            existingProduct.packType === "pack" && Number(existingProduct.qtyPerPack) > 1;

          if (!previouslyQualifiedForChild) {
            await Product.create({
              name: `${updated.name} (Unit)`,
              description: `${updated.description || updated.name} - Single unit from pack of ${updated.qtyPerPack}`,
              costPrice: Math.round(childCostPrice * 100) / 100,
              taxRate: updated.taxRate || 0,
              salePriceIncTax: Math.round(childSalePrice * 100) / 100,
              hotelPrice: unitHotelPrice(updated),
              margin: updated.margin || 0,
              barcode: updated.barcode ? `${updated.barcode}-U` : "",
              category: updated.category || "Top Level",
              images: updated.images || [],
              properties: updated.properties || [],
              quantity: (Number(updated.quantity) || 0) * (Number(updated.qtyPerPack) || 1),
              isStockManaged: updated.isStockManaged !== false,
              minStock: 0,
              packType: "unit",
              qtyPerPack: 1,
              isChildProduct: true,
              parentProduct: updated._id,
              vendors: updated.vendors || [],
              locations: updated.locations || [],
              isArchived: false,
            });
          }
        }
      }

      // Pictures taken off this product leave the bucket once nothing else uses them.
      // Done last, after the "(Unit)" product above has its new pictures too.
      const imageCleanup = await removeImagesIfUnused(
        removedImageUrls(existingProduct.images, updated.images),
        { label: "Product edit" }
      );

      return res.json({
        success: true,
        message: "Product updated successfully",
        data: updated,
        imageCleanup,
      });
    }

    /* =====================
       DELETE PRODUCT
    ===================== */
    if (method === "DELETE") {
      const { id, permanent } = req.query;

      if (!id) {
        return res.status(400).json({
          success: false,
          message: "Product ID required",
        });
      }

      // Permanent delete - Admin only
      if (permanent === "true") {
        if (req.user?.role !== "admin") {
          return res.status(403).json({
            success: false,
            message: "Only Admin can permanently delete products",
          });
        }
        const removed = await Product.findByIdAndDelete(id);
        if (!removed) {
          return res.status(404).json({
            success: false,
            message: "Product not found",
          });
        }

        // Its pictures leave the bucket unless another product (such as its
        // "(Unit)" product) still shows them.
        const imageCleanup = await removeImagesIfUnused(removed.images, { label: "Product delete" });

        return res.json({
          success: true,
          message: "Product permanently deleted",
          imageCleanup,
        });
      }

      const deleted = await Product.findByIdAndUpdate(
        id,
        {
          isArchived: true,
          archivedAt: new Date(),
          archivedReason: "manual-delete",
          quantity: 0,
        },
        { new: true }
      );

      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      return res.json({
        success: true,
        message: "Product archived successfully",
      });
    }

    return res.status(405).json({
      success: false,
      message: `Method ${method} not allowed`,
    });
  } catch (error) {
    console.error("❌ Product API Error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
}

