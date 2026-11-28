import mongoose from "mongoose";

/**
 * Many records store a location by its NAME (products and categories list
 * "Warehouse"/"Hotel", sales store "location: 'Warehouse'", staff, expenses,
 * end-of-day reports...). The location's id never changes, but when its name
 * changes those names must follow, or the till and the website stop finding the
 * location's products and reports split one location into two.
 *
 * Only values that equal the old name exactly (ignoring capitals and spaces
 * around it) are changed.
 */

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// [collection, field, isArrayOfNames]
const NAME_FIELDS = [
  ["products", "locations", true],
  ["categories", "locations", true],
  ["staffs", "location", false],
  ["staffs", "locationName", false],
  ["transactions", "location", false],
  ["expenses", "locationName", false],
  ["endofdayreports", "locationName", false],
  ["orders", "locationName", false],
  ["stocktakes", "locationName", false],
  ["purchaseorders", "location", false],
  ["assets", "location", false],
  ["journalentries", "location", false],
  ["supporttickets", "location", false],
];

export async function renameLocationReferences(oldName, newName) {
  const from = String(oldName || "").trim();
  const to = String(newName || "").trim();
  if (!from || !to || from === to) return { total: 0, byCollection: {} };

  const db = mongoose.connection.db;
  const matchOldName = { $regex: `^\\s*${escapeRegex(from)}\\s*$`, $options: "i" };
  const byCollection = {};
  let total = 0;

  for (const [collectionName, field, isArray] of NAME_FIELDS) {
    try {
      const collection = db.collection(collectionName);
      const result = isArray
        ? await collection.updateMany(
            { [field]: matchOldName },
            { $set: { [`${field}.$[entry]`]: to } },
            { arrayFilters: [{ entry: matchOldName }] }
          )
        : await collection.updateMany({ [field]: matchOldName }, { $set: { [field]: to } });

      if (result.modifiedCount) {
        const key = `${collectionName}.${field}`;
        byCollection[key] = result.modifiedCount;
        total += result.modifiedCount;
      }
    } catch (error) {
      // A missing collection or field type mismatch should not stop the rename.
      console.warn(`Location rename skipped ${collectionName}.${field}:`, error.message);
    }
  }

  return { total, byCollection };
}
