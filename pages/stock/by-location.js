/**
 * What each location has of every product, and where an admin gives each location its own stock.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Search } from "lucide-react";
import Layout from "@/components/Layout";
import { Loader } from "@/components/ui";
import { apiClient } from "@/lib/api-client";
import { downloadCsv } from "@/lib/csv";
import { showAlertDialog, showConfirmDialog, showToast } from "@/lib/dialogs";
import { clearCache } from "@/lib/useIndexedDBCache";
import { useAuth } from "@/lib/useAuth";

const ENDPOINT = "/api/stock-management/by-location";
const ROWS = 100;

const amount = (value) => Number(value || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const messageOf = (error) => error.response?.data?.message || error.message;

export default function StockByLocation() {
  const { isAdmin } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState("all");
  const [rowCount, setRowCount] = useState(ROWS);

  const load = useCallback(async () => {
    setError("");
    try {
      setData((await apiClient.get(ENDPOINT)).data);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const main = data?.locations.find((location) => location._id === data.mainId);
  const others = useMemo(() => (data?.locations || []).filter((location) => location._id !== data.mainId), [data]);
  const otherNames = others.map((location) => location.name).join(" and ");

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const [rule, locationId] = show.split(":");
    return (data?.products || []).filter((product) => {
      if (term && !`${product.name} ${product.barcode}`.toLowerCase().includes(term)) return false;
      if (rule === "has") return product.at[locationId] > 0;
      if (rule === "below") return Object.values(product.at).some((stock) => stock < 0);
      return true;
    });
  }, [data, search, show]);

  const change = async (separate) => {
    const confirmed = await showConfirmDialog(
      separate
        ? {
            title: "Give each location its own stock?",
            message: `The stock in the list becomes what each location has now. After this, a sale, delivery or count at one location leaves the others alone. Every till must already have the latest version: an older one would take the ${otherNames}'s sales from the ${main?.name}.`,
            confirmLabel: "Turn on",
            cancelLabel: "Not yet",
          }
        : {
            title: "Share one stock figure again?",
            message: `Every location will use the total. If you turn this on again later, the ${otherNames} must be counted again.`,
            tone: "warning",
            confirmLabel: "Turn off",
            cancelLabel: "Keep it on",
          }
    );
    if (!confirmed) return;
    setSaving(true);
    try {
      setData((await apiClient.post(ENDPOINT, { separate })).data);
      await Promise.allSettled([clearCache("products_cache"), clearCache("stock_products_cache")]);
      showToast({ message: separate ? "Each location now has its own stock." : "Every location shares one stock figure again.", tone: "success" });
    } catch (err) {
      await showAlertDialog({ title: "Nothing was changed", message: messageOf(err), tone: "danger" });
    } finally {
      setSaving(false);
    }
  };

  const download = () =>
    downloadCsv(`stock-by-location-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Product", "Barcode", "Units per pack", ...data.locations.map((location) => location.name), "Total"],
      ...rows.map((product) => [product.name, product.barcode, product.pack || "", ...data.locations.map((location) => product.at[location._id]), product.total]),
    ]);

  return (
    <Layout title="Stock by Location">
      <div className="page-container">
        <div className="page-content">
          <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h1 className="page-title">Stock by Location</h1>
              <p className="mt-1 text-sm text-gray-600">How much of each product every location has.</p>
            </div>
            {data && (
              <button type="button" onClick={download} className="btn-action flex items-center gap-2 self-start text-sm">
                <Download className="h-4 w-4" /> Download list
              </button>
            )}
          </div>

          {error && (
            <div role="alert" className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}{" "}
              <button type="button" onClick={load} className="font-semibold underline">
                Try again
              </button>
            </div>
          )}
          {!data && !error && (
            <div className="flex justify-center py-20">
              <Loader size="md" text="Loading stock..." />
            </div>
          )}

          {data?.separate && (
            <div className="content-card mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-gray-700">
                Each location has had its own stock since{" "}
                <strong>{new Date(data.since).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</strong>
                {data.by ? `, turned on by ${data.by}` : ""}. Move goods between them with a{" "}
                <Link href="/stock/add?reason=Transfer" className="font-semibold theme-accent-text underline">
                  stock transfer
                </Link>
                .
              </p>
              {isAdmin && (
                <button type="button" onClick={() => change(false)} disabled={saving} className="btn-action-secondary shrink-0 text-sm">
                  {saving ? "Turning off..." : "Turn off"}
                </button>
              )}
            </div>
          )}

          {data && !data.separate && (
            <section className="content-card mb-6 text-sm text-gray-700">
              <h2 className="text-lg font-semibold text-gray-900">Every location shares one stock figure now</h2>
              <p className="mt-1 max-w-3xl">
                Turn this on to give the {otherNames} a stock of its own. What it buys, sells and counts then no longer changes what the {main?.name} has.
              </p>
              <ol className="mt-4 max-w-3xl list-decimal space-y-2 pl-5">
                <li>Install the latest version on every till, and let each one connect to the internet so its sales are sent.</li>
                <li>
                  Check the list below. It shows what each location will start with: products only the {otherNames} sells keep their stock there, and all other stock goes
                  to the {main?.name}.
                </li>
                <li>Turn it on. A copy of today&apos;s figures is kept.</li>
                <li>
                  Do a stock take at the {otherNames}, then apply it. Until then, products both locations sell show 0 there. The till can still sell them.
                </li>
              </ol>
              {data.waitingCounts.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <p className="font-semibold">Apply or cancel these stock takes first. They were counted against the shared figure.</p>
                  <ul className="mt-1 space-y-1">
                    {data.waitingCounts.map((count) => (
                      <li key={count._id}>
                        <Link href={`/stock/stock-take/${count._id}`} className="font-semibold underline">
                          {count.reference}
                        </Link>{" "}
                        {[count.title, count.locationName].filter(Boolean).join(", ")}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => change(true)}
                  disabled={saving || others.length === 0 || data.waitingCounts.length > 0}
                  className="btn-action-primary mt-5 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? "Turning on..." : "Give each location its own stock"}
                </button>
              ) : (
                <p className="mt-4 font-semibold">Only an admin can turn this on.</p>
              )}
            </section>
          )}

          {data && (
            <div className="content-card">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  <input
                    type="search"
                    aria-label="Search products"
                    placeholder="Search by name or barcode"
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setRowCount(ROWS);
                    }}
                    className="form-input !pl-10"
                  />
                </div>
                <select
                  aria-label="Which products to show"
                  value={show}
                  onChange={(event) => {
                    setShow(event.target.value);
                    setRowCount(ROWS);
                  }}
                  className="form-select sm:w-56"
                >
                  <option value="all">All products</option>
                  {data.locations.map((location) => (
                    <option key={location._id} value={`has:${location._id}`}>
                      In stock at {location.name}
                    </option>
                  ))}
                  <option value="below">Below zero</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="table-header-gradient">
                    <tr className="text-left text-white">
                      <th className="px-3 py-2 font-semibold">Product</th>
                      {data.locations.map((location) => (
                        <th key={location._id} className="px-3 py-2 text-right font-semibold">
                          {location.name}
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, rowCount).map((product) => (
                      <tr key={product._id} className="border-b border-gray-100">
                        <td className="px-3 py-2">
                          <Link href={`/products/edit/${product._id}`} className="font-medium text-gray-900 hover:underline">
                            {product.name}
                          </Link>
                          {product.pack > 0 && <span className="block text-xs text-gray-600">Packs of {product.pack}</span>}
                        </td>
                        {data.locations.map((location) => {
                          const stock = product.at[location._id];
                          const notSoldHere = !product.soldAt.includes(location._id) && stock === 0;
                          return (
                            <td key={location._id} className={`px-3 py-2 text-right tabular-nums ${stock < 0 ? "font-semibold text-red-700" : "text-gray-800"}`}>
                              {notSoldHere ? <span className="text-gray-500">—</span> : amount(stock)}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">{amount(product.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length === 0 && <p className="py-8 text-center text-sm text-gray-600">No product matches.</p>}
              {rows.length > rowCount && (
                <button type="button" onClick={() => setRowCount((count) => count + ROWS)} className="btn-action-secondary mt-4 w-full text-sm">
                  Show more ({(rows.length - rowCount).toLocaleString()} left)
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
