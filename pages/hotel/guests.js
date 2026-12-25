/**
 * Hotel → Guests: everyone who has reserved or stayed, with how often and how much.
 */
import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import Loader from "@/components/Loader";
import { LoadError, PageHeader, callHotelApi, plural, stampDay } from "@/components/hotel/shared";
import { formatCurrency, formatNumber } from "@/lib/format";

const COUNTS = [
  { key: "stays", label: "Stays" },
  { key: "nights", label: "Nights" },
  { key: "tables", label: "Tables" },
  { key: "cancelled", label: "Cancelled" },
];

export default function HotelGuestsPage() {
  const [search, setSearch] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await callHotelApi(`/api/hotel/guests?search=${encodeURIComponent(search.trim())}`));
      setError("");
    } catch (loadError) {
      setError(loadError.message);
    }
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(load, search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  const guests = data?.guests || [];
  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Guests" subtitle="Everyone who has reserved a room or table, or is staying now." />
        <div className="content-card !p-4">
          <div className="search-input-wrapper !max-w-none">
            <Search className="search-input-icon" />
            <input
              type="text"
              className="search-input"
              placeholder="Search by name, phone or email"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        {error && !data ? (
          <LoadError message={error} onRetry={load} />
        ) : !data ? (
          <div className="content-card text-center">
            <Loader size="md" text="Loading guests..." />
          </div>
        ) : guests.length === 0 ? (
          <p className="content-card text-sm text-gray-600">
            {search ? "No guest matches that search." : "No guests yet. They appear here once they reserve or check in."}
          </p>
        ) : (
          <div className="content-card overflow-hidden !p-0">
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Guest</th>
                    <th>Contact</th>
                    {COUNTS.map((column) => (
                      <th key={column.key} className="!text-right">
                        {column.label}
                      </th>
                    ))}
                    <th className="!text-right">Paid for rooms</th>
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {guests.map((guest) => (
                    <tr key={guest.key}>
                      <td>
                        <p className="font-semibold text-gray-900">{guest.name}</p>
                        {guest.room && <p className="text-xs font-semibold text-sky-700">In {guest.room} now</p>}
                      </td>
                      <td>
                        {guest.phone && (
                          <a href={`tel:${guest.phone}`} className="block hover:text-sky-700">
                            {guest.phone}
                          </a>
                        )}
                        {guest.email && (
                          <a href={`mailto:${guest.email}`} className="block text-xs hover:text-sky-700">
                            {guest.email}
                          </a>
                        )}
                      </td>
                      {COUNTS.map((column) => (
                        <td key={column.key} className="text-right tabular-nums">
                          {formatNumber(guest[column.key])}
                        </td>
                      ))}
                      <td className="text-right font-semibold tabular-nums">{formatCurrency(guest.spent)}</td>
                      <td className="whitespace-nowrap">{stampDay(guest.lastSeen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-gray-100 px-4 py-3 text-xs text-gray-500">
              {data.total > guests.length ? `Showing ${guests.length} of ${plural(data.total, "guest")}. Search to find others.` : `${plural(data.total, "guest")}.`}{" "}
              Stays are confirmed or completed reservations. Paid for rooms counts completed ones; rooms paid at a till are in the Hotel Report.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
