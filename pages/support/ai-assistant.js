/**
 * Support → AI Assistant: ask questions, read the AI's summary of a period, review its advice, and
 * (admins) set up the AI engine.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import AIMark from "@/components/ai/AIMark";
import AskPanel from "@/components/ai/AskPanel";
import SummaryPanel, { aiRequest } from "@/components/ai/SummaryPanel";
import AdviceCenter from "@/components/ai/AdviceCenter";
import AIProviderPanel from "@/components/ai/AIProviderPanel";
import { useAuth } from "@/lib/useAuth";
import { adviceKindsFor, canSeeSummary } from "@/lib/ai/sections";

/** Turns the engine settings into one sentence when something stops the AI answering. */
function engineProblem(settings) {
  if (!settings) return "";
  if (settings.enabled === false) return "The AI is switched off in AI Engine.";
  if (!settings.activeProvider) return "No AI key has been added yet, so the AI can't answer. Help articles still work.";
  if (settings.lastCheck && settings.lastCheck.ok === false) return settings.lastCheck.error || "The last connection test failed.";
  return "";
}

export default function AIAssistantPage() {
  const { user, isAdmin } = useAuth();
  // The same rules the server uses: a tab only when its figures are ones this account can see
  const adviceKinds = adviceKindsFor(user);
  const tabs = [
    { key: "ask", label: "Ask" },
    ...(canSeeSummary(user) ? [{ key: "summary", label: "Summary" }] : []),
    ...(adviceKinds.length ? [{ key: "advice", label: "Advice" }] : []),
    ...(isAdmin ? [{ key: "engine", label: "AI Engine" }] : []),
  ];
  const [tab, setTab] = useState("ask");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    aiRequest("/api/ai/settings")
      .then((data) => setProblem(engineProblem(data.settings)))
      .catch(() => {});
  }, []);
  const onEngine = useCallback((settings) => setProblem(engineProblem(settings)), []);
  const onProblem = useCallback((message) => setProblem(message), []);

  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <div className="page-header">
          <div className="flex items-center gap-3">
            <AIMark size={44} />
            <div>
              <h1 className="page-title">AI Assistant</h1>
              <p className="page-subtitle">Questions about the business or the app, a summary of how things are going, and advice for each location.</p>
            </div>
          </div>
        </div>

        {problem && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="flex-1">{problem}</p>
            {isAdmin && tab !== "engine" && (
              <button type="button" onClick={() => setTab("engine")} className="btn-action-secondary btn-sm shrink-0">
                Open AI Engine
              </button>
            )}
          </div>
        )}

        <div className="flex gap-1 overflow-x-auto border-b border-gray-200" role="tablist">
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              onClick={() => setTab(entry.key)}
              className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold ${tab === entry.key ? "border-violet-700 text-violet-800" : "border-transparent text-gray-500 hover:text-gray-800"}`}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {tab === "ask" && <AskPanel />}
        {tab === "summary" && <SummaryPanel onEngineProblem={onProblem} />}
        {tab === "advice" && <AdviceCenter isAdmin={isAdmin} onEngineProblem={onProblem} />}
        {tab === "engine" && <AIProviderPanel isAdmin={isAdmin} onProviderChange={onEngine} />}

        <p className="flex items-start gap-2 text-xs text-gray-500">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          The AI works from totals the app works out itself, and only the ones your account can see. Customers&apos; and guests&apos; names and phone numbers are never sent to it.
          It can be wrong: check anything important before acting on it.
        </p>
      </div>
    </div>
  );
}
