/**
 * The AI's write-up of a period, beside the figures it was written from.
 * `compact` is the dashboard's version: the write-up alone. "View more" opens the products and other
 * figures in both.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronDown, RefreshCw } from "lucide-react";
import AIMark from "@/components/ai/AIMark";
import SummaryDetails from "@/components/ai/SummaryDetails";
import { formatCurrency } from "@/lib/format";
import { PERIOD_LABELS } from "@/lib/periods";

export async function aiRequest(url, body, method = body ? "POST" : "GET") {
  const response = await fetch(url, body ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || "Something went wrong. Please try again.");
  return data;
}

const scoreStyle = (score) => (score >= 70 ? "bg-emerald-100 text-emerald-800" : score >= 40 ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800");

function List({ title, items, marker, tone }) {
  if (!items?.length) return null;
  return (
    <div>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-500">{title}</h3>
      <ul className="space-y-1.5 text-sm text-gray-700">
        {items.map((item, index) => (
          <li key={index} className="flex gap-2">
            <span className={`mt-0.5 shrink-0 font-bold ${tone}`}>{marker === "number" ? `${index + 1}.` : marker}</span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Figure({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className="mt-0.5 text-lg font-bold text-gray-900">{value}</p>
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

/** The few figures worth seeing beside the write-up, from whichever sections came back. */
function keyFigures(figures) {
  const rows = [];
  const s = figures?.sales;
  if (s && !s.unavailable) {
    const changeText = s.comparedWithThePeriodBefore?.salesChangePercent;
    rows.push({ label: "Sales", value: formatCurrency(s.sales), hint: `${s.transactions} sales${changeText !== null && changeText !== undefined ? ` · ${changeText > 0 ? "+" : ""}${changeText}% on the days before` : ""}` });
    rows.push({ label: "Gross profit", value: formatCurrency(s.grossProfit), hint: s.grossMarginPercent !== null ? `${s.grossMarginPercent}% of sales` : "" });
  }
  if (figures?.profitAfterExpenses !== undefined) rows.push({ label: "After expenses", value: formatCurrency(figures.profitAfterExpenses), hint: `Expenses ${formatCurrency(figures.expenses?.total)}` });
  if (figures?.stock && !figures.stock.unavailable) rows.push({ label: "To restock now", value: String(figures.stock.restockNow.length), hint: `${figures.stock.notSelling.count} not selling` });
  if (figures?.hotel && !figures.hotel.unavailable) rows.push({ label: "Hotel sales", value: formatCurrency(figures.hotel.hotelSales), hint: figures.hotel.occupancyPercent !== null ? `Rooms ${figures.hotel.occupancyPercent}% full` : "" });
  if (figures?.bakery && !figures.bakery.unavailable) rows.push({ label: "Bakery sold", value: formatCurrency(figures.bakery.soldInBatchesAtCost + figures.bakery.soldOnTillsAtSalePrice), hint: `Batches at cost, plus tills` });
  if (figures?.credit && !figures.credit.unavailable) rows.push({ label: "Customers owe", value: formatCurrency(figures.credit.customersOweNow), hint: `${figures.credit.openCreditSales} open credit sales` });
  return rows;
}

/**
 * The figures "View more" shows: the ones that came with the write-up, else fetched when it is opened
 * (the dashboard's card is sent without them to stay quick). Fetching them never asks the AI.
 */
function useDetails(period, open, given) {
  const [fetched, setFetched] = useState({ period: "", figures: null, error: "" });
  const needed = open && !given && !(fetched.period === period && fetched.figures);
  useEffect(() => {
    if (!needed) return undefined;
    let current = true;
    aiRequest(`/api/ai/summary?period=${period}&figures=only`)
      .then((data) => current && setFetched({ period, figures: data.figures, error: "" }))
      .catch((error) => current && setFetched({ period, figures: null, error: error.message }));
    return () => {
      current = false;
    };
  }, [needed, period]);
  if (given) return { figures: given, error: "" };
  return fetched.period === period ? fetched : { figures: null, error: "" };
}

function MoreButton({ open, onClick }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-violet-700 hover:underline">
      {open ? "View less" : "View more"}
      <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
    </button>
  );
}

function Details({ figures, error }) {
  if (figures) return <SummaryDetails figures={figures} />;
  if (error) return <p className="text-sm text-red-700">{error}</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-2" aria-label="Loading">
      <div className="h-40 animate-pulse rounded-lg bg-gray-100" />
      <div className="h-40 animate-pulse rounded-lg bg-gray-100" />
    </div>
  );
}

export default function SummaryPanel({ period: fixedPeriod, compact = false, onEngineProblem, isAdmin = false }) {
  const [period, setPeriod] = useState(fixedPeriod || "today");
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (fixedPeriod) setPeriod(fixedPeriod);
  }, [fixedPeriod]);

  const load = useCallback(
    async (regenerate = false) => {
      setState((current) => ({ ...current, loading: true, error: "" }));
      try {
        // The dashboard's card shows only the write-up, so a recent one is enough (quick)
        const data = await aiRequest(`/api/ai/summary?period=${period}${regenerate ? "&regenerate=true" : ""}${compact ? "&quick=true" : ""}`);
        setState({ loading: false, data, error: "" });
        if (data.error) onEngineProblem?.(data.error);
      } catch (error) {
        setState({ loading: false, data: null, error: error.message });
      }
    },
    [period, compact, onEngineProblem]
  );

  useEffect(() => {
    load();
  }, [load]);

  const { data, loading, error } = state;
  const insight = data?.insight;
  const figures = keyFigures(data?.figures);
  // While another period is loading, its own figures aren't here yet
  const details = useDetails(period, open, !loading && data?.period === period ? data?.figures : null);
  const moreButton = <MoreButton open={open} onClick={() => setOpen(!open)} />;

  // The dashboard's card is short until it is opened
  const brief = compact && !open;

  // On the dashboard, an AI that isn't set up is only worth a line, and only for an admin
  if (compact && !loading && !insight && (data?.error || error)) {
    if (!isAdmin) return null;
    return (
      <section className="space-y-4 rounded-lg border border-gray-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-xs text-gray-600">
            <AIMark size={20} />
            <span>
              No AI summary: {data?.error || error}{" "}
              <Link href="/support/ai-assistant" className="font-semibold text-violet-700 hover:underline">
                AI Assistant
              </Link>
            </span>
          </p>
          {moreButton}
        </div>
        {open && <Details {...details} />}
      </section>
    );
  }

  return (
    <section className="content-card space-y-4" aria-busy={loading}>
      <div className="flex flex-wrap items-center gap-2">
        <AIMark size={28} talking={loading} />
        <h2 className="text-base font-bold text-gray-900">AI summary{compact ? ` · ${PERIOD_LABELS[period] || ""}` : ""}</h2>
        {insight?.healthScore > 0 && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${scoreStyle(insight.healthScore)}`}>{insight.healthScore}/100</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!fixedPeriod && (
            <select value={period} onChange={(event) => setPeriod(event.target.value)} className="form-select !w-auto !py-1.5 text-sm" aria-label="Period">
              {Object.entries(PERIOD_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          )}
          <button type="button" onClick={() => load(true)} disabled={loading} className="btn-action-secondary btn-sm inline-flex items-center gap-1.5 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> {insight ? "Write again" : "Write it"}
          </button>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : loading && !data ? (
        <div className="space-y-2" aria-label="Loading">
          <div className="h-3 w-full animate-pulse rounded bg-gray-100" />
          <div className="h-3 w-4/5 animate-pulse rounded bg-gray-100" />
        </div>
      ) : (
        <>
          {data?.error && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {insight ? "Showing the last summary. " : "The AI couldn't write a summary. "}
                {data.error}
              </span>
            </p>
          )}
          {insight?.summary && <p className="text-sm leading-relaxed text-gray-800">{insight.summary}</p>}
          {!compact && figures.length > 0 && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {figures.map((figure) => (
                <Figure key={figure.label} {...figure} />
              ))}
            </div>
          )}
          {insight && (
            <div className={`grid gap-5 ${compact ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-4"}`}>
              <List title="Went well" items={brief ? insight.highlights?.slice(0, 3) : insight.highlights} marker="●" tone="text-emerald-600" />
              <List title="Watch out for" items={brief ? insight.risks?.slice(0, 3) : insight.risks} marker="▲" tone="text-red-600" />
              {!brief && <List title="Opportunities" items={insight.opportunities} marker="◆" tone="text-sky-600" />}
              {!brief && <List title="What to do" items={insight.recommendations} marker="number" tone="text-violet-700" />}
            </div>
          )}
          {open && <Details {...details} />}
          {moreButton}
          <p className="text-xs text-gray-500">
            {insight?.generatedAt ? `Written ${new Date(insight.generatedAt).toLocaleString("en-NG")}${data?.cached ? " (saved)" : ""}. ` : ""}
            Worked out from the app&apos;s own figures{compact ? " for every site" : ""}; the AI only writes about them.
            {compact && (
              <>
                {" "}
                <Link href="/support/ai-assistant" className="font-semibold text-violet-700 hover:underline">
                  Open the AI Assistant
                </Link>
              </>
            )}
          </p>
        </>
      )}
    </section>
  );
}
