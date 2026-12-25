/**
 * Advice from the AI for a manager to review, one location at a time: approve, reject, mark as done.
 * An admin asks for new advice; nothing in the business changes because of it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, MapPin, RefreshCw } from "lucide-react";
import AIMark from "@/components/ai/AIMark";
import { useDialog } from "@/components/DialogProvider";
import { aiRequest } from "@/components/ai/SummaryPanel";
import { formatCurrency, formatNumber } from "@/lib/format";

const KINDS = [
  { key: "business", label: "Where to focus", ask: "Ask for business advice" },
  { key: "restock", label: "Restock", ask: "Work out what to restock" },
  { key: "products", label: "Products", ask: "Review products" },
  { key: "bakery", label: "Bakery", ask: "Plan the baking" },
  { key: "hotel", label: "Hotel", ask: "Advise on the hotel" },
];
const PRIORITY = {
  critical: "bg-red-100 text-red-800",
  high: "bg-orange-100 text-orange-800",
  medium: "bg-amber-100 text-amber-800",
  low: "bg-sky-100 text-sky-800",
};
const STATUS = {
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  approved: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  rejected: "bg-gray-100 text-gray-600 ring-gray-200",
  implemented: "bg-sky-50 text-sky-800 ring-sky-200",
};
const STATUS_LABEL = { pending: "Waiting for review", approved: "Approved", rejected: "Rejected", implemented: "Done" };
const qty = (value) => formatNumber(value || 0, { maximumFractionDigits: 1 });

function Notes({ notes }) {
  if (!notes?.length) return null;
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-gray-700">
      {notes.map((note, index) => (
        <li key={index}>
          {note.product ? <strong>{note.product}: </strong> : null}
          {note.note}
        </li>
      ))}
    </ul>
  );
}

function Table({ head, rows }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead className="bg-gray-50 text-left text-gray-500">
          <tr>
            {head.map((cell, index) => (
              <th key={cell} className={`px-2.5 py-1.5 font-semibold ${index ? "text-right" : ""}`}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 tabular-nums">
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index} className={`px-2.5 py-1.5 ${index ? "text-right" : "font-medium text-gray-900"}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The worked-out part of each kind of advice. */
function Details({ advice }) {
  const data = advice.data || {};
  const restock = [...(data.urgent || []), ...(data.atMinimum || [])];
  // Advice saved before moving stock was suggested has no such column
  const canMove = restock.some((line) => line.move);
  const move = (line) => (canMove ? [line.move ? `${qty(line.move.quantity)} from ${line.move.from}` : "—"] : []);
  const inStock = (line) => `${line.stockSplitIsEstimated ? "≈ " : ""}${qty(line.inStock)}`;
  switch (advice.recommendationType) {
    case "restock":
      return (
        <div className="space-y-3">
          <Table
            head={["Needed now", "In stock", "Sells a day", "Days left", ...(canMove ? ["Move"] : []), "Order", "Cost"]}
            rows={(data.urgent || []).map((line) => [line.product, inStock(line), qty(line.sellsPerDay), line.daysLeft === null ? "—" : line.inStock <= 0 ? "out" : line.daysLeft < 1 ? "under 1" : line.daysLeft, ...move(line), qty(line.order), formatCurrency(line.cost)])}
          />
          <Table head={["At minimum", "In stock", ...(canMove ? ["Move"] : []), "Order", "Cost"]} rows={(data.atMinimum || []).map((line) => [line.product, inStock(line), ...move(line), qty(line.order), formatCurrency(line.cost)])} />
          {restock.some((line) => line.stockSplitIsEstimated) && (
            <p className="text-[11px] text-gray-500">≈ The records don&apos;t show for certain how much of this is at each location. Count it before ordering.</p>
          )}
          {data.lowButNotSelling?.length > 0 && (
            <p className="text-xs text-gray-600">
              <strong>Low but not selling, so not ordered:</strong> {data.lowButNotSelling.map((line) => line.product).join(", ")}
            </p>
          )}
          <Notes notes={data.notes} />
          {data.totalCost > 0 && (
            <p className="text-xs text-gray-700">
              {canMove ? "Ordering the rest" : "Ordering all of it"}: <strong>{formatCurrency(data.totalCost)}</strong>
            </p>
          )}
          {data.assumptions && (
            <p className="text-[11px] text-gray-500">
              From the last {data.assumptions.salesWindowDays} days of sales{advice.locationName ? ` at ${advice.locationName}` : ""}, allowing {data.assumptions.leadDays} days for delivery, {data.assumptions.safetyDays} days&apos; cushion and{" "}
              {data.assumptions.coverDays} days of stock after it arrives. Bread is baked, so it isn&apos;t on this list.
            </p>
          )}
        </div>
      );
    case "bakery":
      return (
        <div className="space-y-3">
          <Table
            head={["Bread", "Baked a day", "Sold a day", "Came back", "Bake a day"]}
            rows={(data.plan || []).map((line) => [line.product, qty(line.bakedPerDay), qty(line.soldPerDay), line.returnRatePercent === null ? "—" : `${line.returnRatePercent}%`, <strong key="b">{qty(line.suggestedBakePerDay)}</strong>])}
          />
          <p className="text-[11px] text-gray-500">From the last 14 days: what sold in batches and on the tills, plus a tenth, or no extra when over a fifth comes back.</p>
          <Notes notes={data.notes} />
        </div>
      );
    case "products":
      return <Table head={["Product", "Group", "What to do"]} rows={(data.products || []).map((row) => [row.name, row.group, row.action])} />;
    case "business":
    case "hotel":
      return (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            {(data.actions || []).map((action, index) => (
              <div key={index} className="rounded-lg bg-gray-50 p-2.5 text-xs">
                <p className="flex items-center gap-2 font-semibold text-gray-900">
                  {action.title}
                  {action.priority && <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${PRIORITY[action.priority]}`}>{action.priority}</span>}
                </p>
                <p className="mt-0.5 text-gray-600">{action.detail}</p>
              </div>
            ))}
          </div>
          {data.risks?.length > 0 && <p className="text-xs text-gray-600"><strong>Risks:</strong> {data.risks.join(" · ")}</p>}
        </div>
      );
    default:
      return null;
  }
}

function AdviceCard({ advice, isAdmin, busy, onDecide }) {
  const [open, setOpen] = useState(false);
  return (
    <article className="content-card !p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${PRIORITY[advice.priority] || PRIORITY.medium}`}>{advice.priority}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${STATUS[advice.status]}`}>{STATUS_LABEL[advice.status]}</span>
            {advice.locationName && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800 ring-1 ring-violet-200">
                <MapPin className="h-3 w-3" /> {advice.locationName}
              </span>
            )}
            <span className="text-[11px] text-gray-500">{KINDS.find((kind) => kind.key === advice.recommendationType)?.label}</span>
          </div>
          <h3 className="mt-1.5 text-sm font-semibold text-gray-900">{advice.title}</h3>
          <p className="mt-0.5 text-sm text-gray-700">{advice.summary}</p>
          {advice.data?.aiUnavailable && <p className="mt-1 text-xs text-amber-800">Worked out without the AI&apos;s comments: {advice.data.aiUnavailable}</p>}
        </div>
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-violet-700">
          {open ? "Less" : "Details"} {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-2 border-t border-gray-100 pt-3">
          <Details advice={advice} />
          <p className="text-[11px] text-gray-500">
            {new Date(advice.generatedAt).toLocaleString("en-NG")} · {advice.model === "worked out" ? "worked out from the figures" : advice.model || "AI"}
            {advice.confidence ? ` · ${advice.confidence}% sure` : ""}
          </p>
        </div>
      )}
      {(advice.decidedBy || advice.rejectedReason) && (
        <p className="mt-2 text-[11px] text-gray-500">
          {STATUS_LABEL[advice.status]} by {advice.decidedBy || "an admin"}
          {advice.decidedAt ? ` on ${new Date(advice.decidedAt).toLocaleDateString("en-NG")}` : ""}
          {advice.rejectedReason ? `: ${advice.rejectedReason}` : ""}
        </p>
      )}
      {isAdmin && ["pending", "approved"].includes(advice.status) && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
          {advice.status === "pending" && (
            <button type="button" disabled={busy} onClick={() => onDecide(advice, "approve")} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              Approve
            </button>
          )}
          {advice.status === "approved" && (
            <button type="button" disabled={busy} onClick={() => onDecide(advice, "implement")} className="rounded-lg border border-sky-300 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50">
              Mark as done
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => onDecide(advice, "reject")} className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
            Reject
          </button>
        </div>
      )}
    </article>
  );
}

export default function AdviceCenter({ isAdmin = false, onEngineProblem }) {
  const { prompt, toast } = useDialog();
  const [kind, setKind] = useState("all");
  const [advice, setAdvice] = useState(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState("");
  const [busyId, setBusyId] = useState("");
  // Each location with the kinds of advice that apply there and this account may read
  const [locations, setLocations] = useState(null);
  const [locationId, setLocationId] = useState("");
  const latest = useRef(0);
  // Until one is picked, the server answers for the first
  const location = locations?.find((entry) => entry._id === locationId) || locations?.[0] || null;
  const kinds = location ? KINDS.filter((entry) => location.kinds.includes(entry.key)) : [];

  const load = useCallback(async () => {
    const request = ++latest.current;
    const query = new URLSearchParams({ ...(locationId ? { locationId } : {}), ...(kind === "all" ? {} : { type: kind }) });
    try {
      const data = await aiRequest(`/api/ai/advice?${query}`);
      // A slower answer for the location or kind chosen before must not replace this one
      if (request !== latest.current) return;
      setLocations(data.locations || []);
      setAdvice(data.advice || []);
      setError("");
    } catch (loadError) {
      if (request === latest.current) setError(loadError.message);
    }
  }, [kind, locationId]);

  const chooseLocation = (entry) => {
    if (entry._id === location?._id) return;
    setAdvice(null);
    if (!entry.kinds.includes(kind)) setKind("all");
    setLocationId(entry._id);
  };

  useEffect(() => {
    load();
  }, [load]);

  const ask = async (type) => {
    setAsking(type);
    try {
      const data = await aiRequest("/api/ai/advice", { type, locationId: location._id });
      if (data.error) {
        onEngineProblem?.(data.error);
        toast({ title: data.recommendation ? "Worked out without the AI" : "No advice", message: data.error, tone: data.recommendation ? "warning" : "danger" });
      } else {
        toast({ title: `Advice ready for ${location.name}`, message: "It's waiting for review below.", tone: "success" });
      }
      await load();
    } catch (askError) {
      toast({ title: "No advice", message: askError.message, tone: "danger" });
    } finally {
      setAsking("");
    }
  };

  const decide = async (item, action) => {
    let reason = "";
    if (action === "reject") {
      reason = await prompt({ title: "Reject this advice?", message: "Say why, so others can see.", placeholder: "Reason", required: true, confirmLabel: "Reject", tone: "danger" });
      if (!reason) return;
    }
    setBusyId(item._id);
    try {
      await aiRequest("/api/ai/advice", { id: item._id, action, reason }, "PUT");
      await load();
    } catch (decideError) {
      toast({ title: "Not changed", message: decideError.message, tone: "danger" });
    } finally {
      setBusyId("");
    }
  };

  return (
    <section className="space-y-4" aria-label="Advice">
      {locations?.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Location">
          {locations.map((entry) => (
            <button
              key={entry._id}
              type="button"
              onClick={() => chooseLocation(entry)}
              disabled={Boolean(asking)}
              aria-pressed={entry._id === location._id}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60 ${entry._id === location._id ? "bg-violet-700 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-violet-50"}`}
            >
              <MapPin className="h-4 w-4" /> {entry.name}
            </button>
          ))}
        </div>
      )}

      {isAdmin && location && (
        <div className="content-card flex flex-wrap items-center gap-2 !p-4">
          <p className="mr-auto flex items-center gap-2 text-sm text-gray-700">
            <AIMark size={26} talking={Boolean(asking)} />
            <span>
              Ask the AI for advice about <strong>{location.name}</strong>. It works from its last 14 to 30 days of figures.
            </span>
          </p>
          {kinds.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => ask(entry.key)}
              disabled={Boolean(asking)}
              className="btn-action-secondary btn-sm inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {asking === entry.key && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              {entry.ask}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {[{ key: "all", label: "All" }, ...kinds].map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => setKind(entry.key)}
            aria-pressed={kind === entry.key}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${kind === entry.key ? "bg-violet-700 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-violet-50"}`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {error ? (
        <p className="content-card text-sm text-red-700">{error}</p>
      ) : !advice ? (
        <div className="content-card h-24 animate-pulse" aria-label="Loading" />
      ) : !location ? (
        <p className="content-card text-sm text-gray-600">Advice is for one location at a time, and there are none yet. Add one in Setup first.</p>
      ) : advice.length === 0 ? (
        <p className="content-card text-sm text-gray-600">No advice for {location.name}{kind === "all" ? "" : ` under ${KINDS.find((entry) => entry.key === kind)?.label}`} yet.{isAdmin ? " Use the buttons above to ask for some." : " An admin can ask for some."}</p>
      ) : (
        <div className="space-y-3">
          {advice.map((item) => (
            <AdviceCard key={item._id} advice={item} isAdmin={isAdmin} busy={busyId === item._id} onDecide={decide} />
          ))}
        </div>
      )}
    </section>
  );
}
