/**
 * A suggested selling price from the AI, under the product form's Sale Price. Applying it only fills
 * the field: the price changes when the product is saved.
 */
import { useState } from "react";
import { X } from "lucide-react";
import AIMark from "@/components/ai/AIMark";
import { aiRequest } from "@/components/ai/SummaryPanel";
import { formatCurrency } from "@/lib/format";

export default function AIPriceSuggestion({ productId, currentPrice, onApply }) {
  const [state, setState] = useState({ status: "idle" }); // idle | loading | ready | error | closed

  const ask = async (regenerate = false) => {
    setState({ status: "loading" });
    try {
      const data = await aiRequest(`/api/ai/price?productId=${productId}${regenerate ? "&regenerate=true" : ""}`);
      if (!data.recommendation) throw new Error(data.error || "The AI didn't suggest a price.");
      setState({ status: "ready", advice: data.recommendation, note: data.error });
    } catch (error) {
      setState({ status: "error", error: error.message });
    }
  };

  if (!productId || state.status === "closed") return null;
  if (state.status === "idle") {
    return (
      <button type="button" onClick={() => ask()} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline">
        <AIMark size={18} /> Suggest a price with AI
      </button>
    );
  }
  if (state.status === "loading") return <p className="mt-2 flex items-center gap-1.5 text-xs text-violet-700"><AIMark size={18} talking /> Looking at its cost and sales…</p>;
  if (state.status === "error") {
    return (
      <p className="mt-2 text-xs text-gray-600">
        {state.error}{" "}
        <button type="button" onClick={() => ask()} className="font-semibold text-violet-700 hover:underline">
          Try again
        </button>
      </p>
    );
  }

  const { data = {}, summary, confidence } = state.advice;
  const suggested = Number(data.recommendedPrice) || 0;
  const difference = suggested - (Number(currentPrice) || 0);
  // Never offer to put a price of nothing on a product
  const canUse = suggested > 0 && Math.abs(difference) >= 1;
  return (
    <div className="mt-2 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold text-violet-900">
          <AIMark size={20} className="mr-1.5 align-middle" />
          AI suggests {formatCurrency(suggested)}
          {Math.abs(difference) >= 1 && (
            <span className={`ml-2 text-xs ${difference > 0 ? "text-emerald-700" : "text-red-700"}`}>
              {difference > 0 ? "▲" : "▼"} {formatCurrency(Math.abs(difference))}
            </span>
          )}
        </p>
        <button type="button" onClick={() => setState({ status: "closed" })} aria-label="Close" className="text-gray-500 hover:text-gray-800">
          <X className="h-4 w-4" />
        </button>
      </div>
      {summary && <p className="mt-1 text-xs text-gray-700">{summary}</p>}
      <p className="mt-1 text-[11px] text-gray-500">
        {data.marginPercent !== null && data.marginPercent !== undefined ? `Margin at that price: ${data.marginPercent}% · ` : ""}
        {confidence ? `${confidence}% sure · ` : ""}It can be wrong: check before saving.
      </p>
      {state.note && <p className="mt-1 text-[11px] text-amber-800">This is the last suggestion saved: {state.note}</p>}
      <div className="mt-2 flex gap-2">
        {canUse && (
          <button type="button" onClick={() => { onApply(suggested); setState({ status: "closed" }); }} className="rounded-md bg-violet-700 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-800">
            Use {formatCurrency(suggested)}
          </button>
        )}
        <button type="button" onClick={() => ask(true)} className="rounded-md border border-violet-300 px-3 py-1 text-xs font-semibold text-violet-800 hover:bg-violet-100">
          Ask again
        </button>
      </div>
    </div>
  );
}
