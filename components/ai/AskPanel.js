/**
 * Ask the AI about the business or about using the app. Answers use only the figures the person's
 * account can see.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Send } from "lucide-react";
import AIMark from "@/components/ai/AIMark";
import { aiRequest } from "@/components/ai/SummaryPanel";
import { renderAssistantText } from "@/components/ai/assistantText";

export default function AskPanel() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [suggestions, setSuggestions] = useState({ business: [], support: [] });
  const endRef = useRef(null);

  useEffect(() => {
    aiRequest("/api/ai/chat")
      .then((data) => setSuggestions(data.suggestions || { business: [], support: [] }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, sending]);

  const send = useCallback(
    async (text) => {
      const question = String(text ?? input).trim();
      if (!question || sending) return;
      const next = [...messages, { role: "user", content: question }];
      setMessages(next);
      setInput("");
      setSending(true);
      try {
        const data = await aiRequest("/api/ai/chat", { message: question, history: next.slice(-8), mode: "business" });
        setMessages([...next, { role: "assistant", content: data.response, source: data.source, articles: data.articles, error: data.error }]);
      } catch (error) {
        setMessages([...next, { role: "assistant", content: error.message, source: "error" }]);
      } finally {
        setSending(false);
      }
    },
    [input, messages, sending]
  );

  return (
    <section className="content-card flex h-[34rem] flex-col !p-0" aria-label="Ask the AI">
      <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3">
        <AIMark size={28} talking={sending} />
        <h2 className="text-base font-bold text-gray-900">Ask</h2>
        <span className="ml-auto text-xs text-gray-500">About the business, or how to do something in the app</span>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {messages.length === 0 && (
          <div className="py-6 text-center">
            <p className="mb-4 text-sm text-gray-600">Try one of these, or type your own question.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {[...suggestions.business.slice(0, 5), ...suggestions.support.slice(0, 3)].map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => send(question)}
                  className="rounded-full bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-800 ring-1 ring-violet-200 hover:bg-violet-100"
                >
                  {question}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message, index) => {
          const isError = message.role === "assistant" && message.source === "error";
          return (
            <div key={index} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
              {message.role === "assistant" && <AIMark size={28} className="mr-2 mt-auto" />}
              <div
                className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm ${
                  message.role === "user" ? "bg-violet-700 text-white" : isError ? "border border-red-200 bg-red-50 text-red-800" : "bg-gray-100 text-gray-800"
                }`}
              >
                {isError && (
                  <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
                    <AlertTriangle className="h-3 w-3" /> AI unavailable
                  </p>
                )}
                {message.role === "user" ? <p className="whitespace-pre-wrap">{message.content}</p> : <div className="space-y-1.5 leading-relaxed">{renderAssistantText(message.content)}</div>}
                {message.source === "help" && (
                  <p className="mt-2 flex items-center gap-1 text-[11px] text-gray-500">
                    <BookOpen className="h-3 w-3" /> From the help articles{message.error ? ": the AI didn't answer" : ""}
                  </p>
                )}
                {message.source === "ai" && <p className="mt-1.5 text-[10px] text-gray-500">Written by the AI from the app&apos;s figures. Check anything important.</p>}
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="flex">
            <AIMark size={28} talking className="mr-2 mt-auto" />
            <div className="w-fit animate-pulse rounded-xl bg-gray-100 px-4 py-2.5 text-sm text-gray-500">Thinking…</div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="flex gap-2 border-t border-gray-200 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask about sales, stock, the bakery, the hotel…"
          className="form-input flex-1"
          disabled={sending}
          aria-label="Your question"
          maxLength={1500}
        />
        <button type="submit" disabled={sending || !input.trim()} className="btn-action-primary disabled:opacity-50" aria-label="Send">
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
