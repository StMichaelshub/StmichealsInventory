import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTimes } from "@fortawesome/free-solid-svg-icons";

const EVERYTHING = { where: "here", vendorId: "", categoryId: "" };

function Choice({ label, value, onChange, options, hint }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-gray-700">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className="form-select">
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      {hint && <span className="mt-1.5 block text-sm text-gray-600">{hint}</span>}
    </label>
  );
}

/** Chooses which products go on the list: by where they are kept, vendor and category. */
export default function CreateListDialog({ options, isBusy, onCreate, onClose }) {
  const [filters, setFilters] = useState(EVERYTHING);
  const set = (name) => (value) => setFilters((current) => ({ ...current, [name]: value }));
  const hints = {
    all: "Lists every product, wherever it is kept.",
    none: "Products with no location set on their page. Set one so they show on the right list next time.",
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="create-list" className="w-full max-w-xl rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div>
            <h2 id="create-list" className="text-xl font-semibold text-gray-900">Create Stocktake List</h2>
            <p className="mt-1 text-sm text-gray-600">Choose the products to count. As it is, it lists everything kept at {options.here}.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
            <FontAwesomeIcon icon={faTimes} className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 px-5 py-5">
          <Choice
            label="Kept at"
            value={filters.where}
            onChange={set("where")}
            hint={hints[filters.where]}
            options={[
              { value: "here", label: `${options.here} (this stock take)` },
              ...options.otherLocations,
              { value: "all", label: "All locations" },
              { value: "none", label: "No location set yet" },
            ]}
          />
          <Choice label="Vendor" value={filters.vendorId} onChange={set("vendorId")} options={[{ value: "", label: "All vendors" }, ...options.vendors]} />
          <Choice label="Category" value={filters.categoryId} onChange={set("categoryId")} options={[{ value: "", label: "All categories" }, ...options.categories]} />
        </div>
        <div className="flex flex-col-reverse gap-3 border-t border-gray-200 px-5 py-4 sm:flex-row sm:justify-between">
          <button type="button" onClick={() => setFilters(EVERYTHING)} className="btn-action w-full sm:w-auto">Reset</button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              onCreate({
                where: filters.where,
                vendorIds: filters.vendorId ? [filters.vendorId] : [],
                categoryIds: filters.categoryId ? [filters.categoryId] : [],
              })
            }
            className="btn-action-primary w-full sm:w-auto"
          >
            {isBusy ? "Creating..." : "Create List"}
          </button>
        </div>
      </div>
    </div>
  );
}
