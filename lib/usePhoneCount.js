/**
 * Everything the phone counter keeps for one stock take: who is signed in, the list of products, and
 * the counts not sent yet.
 *
 * The list is loaded once and kept on the phone. A count goes on the phone's list and into a queue at
 * once, and the queue is sent whenever there is a connection, so counting never waits for the network.
 * The queue is kept in the phone's storage under the person's own id, so it outlives a closed page and
 * is never sent under somebody else's name.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { clearItemCount } from "@/lib/stockTakeCounts";

/** How often to look for other counters' changes while the page is open. */
const REFRESH_EVERY_MS = 60 * 1000;
/** How often to try sending again while counts are waiting. */
const RETRY_EVERY_MS = 20 * 1000;

const KEYS = {
  session: (id) => `stockTakePhone:session:${id}`,
  list: (id) => `stockTakePhone:list:${id}`,
  queue: (id, staffId) => `stockTakePhone:queue:${id}:${staffId}`,
};

function readStored(storage, key) {
  try {
    return JSON.parse(window[storage].getItem(key) || "null");
  } catch {
    return null;
  }
}

function writeStored(storage, key, value) {
  try {
    if (value === null) window[storage].removeItem(key);
    else window[storage].setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the page still works, it only starts empty next time
  }
}

/** Lists of counts done before are no use on this phone any more. */
function dropOtherLists(id) {
  try {
    const keep = KEYS.list(id);
    Object.keys(localStorage)
      .filter((key) => key.startsWith(KEYS.list("")) && key !== keep)
      .forEach((key) => localStorage.removeItem(key));
  } catch {}
}

/** The list as this person sees it: the server's, with their own unsent counts on top. */
function withQueue(items, queue) {
  if (Object.keys(queue).length === 0) return items;
  return items.map((item) => {
    const entry = queue[item._id];
    if (!entry) return item;
    if (entry.clear) {
      const cleared = { ...item };
      clearItemCount(cleared);
      return cleared;
    }
    return { ...item, countedQty: entry.countedQty, countedBy: entry.by, countedAt: entry.at };
  });
}

class PhoneError extends Error {
  constructor(message, details = {}) {
    super(message);
    Object.assign(this, details);
  }
}

const NO_CONNECTION = "No connection. Connect to the internet and try again.";

/** Calls the phone API. No signal throws `offline`; a refusal throws the server's own words. */
async function request(url, { token, ...options } = {}) {
  let res;
  try {
    res = await fetch(url, {
      ...options,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new PhoneError(NO_CONNECTION, { offline: true });
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  // A weak connection can also answer with an error page of its own
  if (!data) throw new PhoneError(NO_CONNECTION, { offline: true });
  throw new PhoneError(data.error || "Something went wrong. Please try again.", { ...data, status: res.status });
}

export default function usePhoneCount(id) {
  const [session, setSession] = useState(null); // { token, staffId, staffName, seesSystem }
  const [ready, setReady] = useState(false);
  const [stockTake, setStockTake] = useState(null);
  const [items, setItems] = useState(null);
  const [online, setOnline] = useState(true);
  const [closed, setClosed] = useState(false);
  const [sending, setSending] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState(null); // { tone: "success" | "error", text }

  const serverItems = useRef(null); // the list as last heard from the server
  const version = useRef("");
  const queue = useRef({}); // itemId -> { countedQty | clear, at, by, seen }
  const busy = useRef(false);
  const token = session?.token;
  const staffId = session?.staffId;

  useEffect(() => {
    if (!id) return;
    setSession(readStored("sessionStorage", KEYS.session(id)));
    setOnline(navigator.onLine !== false);
    setReady(true);
  }, [id]);

  const showList = useCallback(() => {
    setItems(serverItems.current && withQueue(serverItems.current, queue.current));
  }, []);

  const queueChanged = useCallback(() => {
    const entries = queue.current;
    const count = Object.keys(entries).length;
    writeStored("localStorage", KEYS.queue(id, staffId), count > 0 ? entries : null);
    setWaiting(count);
    showList();
  }, [id, staffId, showList]);

  const forget = useCallback(() => {
    writeStored("sessionStorage", KEYS.session(id), null);
    writeStored("localStorage", KEYS.list(id), null);
    queue.current = {};
    serverItems.current = null;
    version.current = "";
    setWaiting(0);
    setSession(null);
    setItems(null);
    setStockTake(null);
    setLoadError("");
  }, [id]);

  /** Signs out. Counts not sent yet stay on the phone and go when the same person signs in again. */
  const signOut = useCallback(() => {
    forget();
    setMessage(null);
  }, [forget]);

  const failed = useCallback(
    (error, { quiet = false } = {}) => {
      if (error.offline) {
        setOnline(false);
        if (!serverItems.current) setLoadError(NO_CONNECTION);
        return;
      }
      if (error.status === 401) {
        forget();
        setMessage({ tone: "error", text: "Please sign in again. Counts not sent yet are kept on this phone." });
        return;
      }
      if (error.closed) setClosed(true);
      if (!serverItems.current) setLoadError(error.message);
      else if (!quiet) setMessage({ tone: "error", text: error.message });
    },
    [forget]
  );

  const url = `/api/stock-take/mobile/count?id=${id}`;

  /** Loads the list, or only asks whether it changed when the phone already has one. */
  const loadList = useCallback(
    async ({ fresh = false } = {}) => {
      if (!token) return;
      if (fresh) version.current = "";
      try {
        const data = await request(version.current ? `${url}&since=${version.current}` : url, { token });
        setOnline(true);
        setLoadError("");
        if (data.unchanged) return;
        version.current = data.version;
        serverItems.current = data.items || [];
        setStockTake(data.stockTake);
        showList();
        writeStored("localStorage", KEYS.list(id), { version: data.version, stockTake: data.stockTake, items: data.items, staffId });
      } catch (error) {
        failed(error, { quiet: true });
      }
    },
    [token, url, id, staffId, showList, failed]
  );

  /** Sends every waiting count together. What does not get through stays in the queue. */
  const sendWaiting = useCallback(async () => {
    if (busy.current || !token) return;
    busy.current = true;
    setSending(true);
    try {
      // Again for counts made while the last ones were on their way
      while (Object.keys(queue.current).length > 0) {
        const entries = Object.entries(queue.current);
        const data = await request(url, {
          token,
          method: "PUT",
          body: JSON.stringify({
            counts: entries.map(([itemId, { countedQty, clear, at, seen }]) => ({
              itemId,
              ...(clear ? { clear } : { countedQty, ageMs: Date.now() - new Date(at).getTime() }),
              seen,
            })),
          }),
        });
        setOnline(true);
        const saved = new Map((data.items || []).map((item) => [String(item._id), item]));
        serverItems.current = (serverItems.current || []).map((item) =>
          saved.has(String(item._id)) ? { ...item, ...saved.get(String(item._id)), barcode: item.barcode } : item
        );
        for (const [itemId, entry] of entries) {
          const now = queue.current[itemId];
          if (now === entry) delete queue.current[itemId];
          else if (now && saved.has(itemId)) now.seen = saved.get(itemId).countedAt;
        }
        queueChanged();

        // Nobody else saved anything in between, so the phone's list is up to date as it is
        const upToDate = data.was === version.current && !data.rejected?.length;
        version.current = upToDate ? data.version : "";
        if (data.rejected?.length) {
          const [first, ...others] = data.rejected;
          const more = others.length > 0 ? ` ${others.length} more ${others.length === 1 ? "was" : "were"} not saved either.` : "";
          setMessage({ tone: "error", text: `${first.product || "A count"} was not saved: ${first.reason}.${more}` });
        }
        if (!upToDate) await loadList({ fresh: true });
        else writeStored("localStorage", KEYS.list(id), { version: version.current, stockTake, items: serverItems.current, staffId });
      }
    } catch (error) {
      failed(error);
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [token, url, id, staffId, stockTake, queueChanged, loadList, failed]);

  // The timers and listeners below always call the latest version of these
  const latest = useRef({});
  latest.current = { loadList, sendWaiting };

  // Signed in: first what the phone holds, then the server's
  useEffect(() => {
    if (!token) return undefined;
    dropOtherLists(id);
    queue.current = readStored("localStorage", KEYS.queue(id, staffId)) || {};
    setWaiting(Object.keys(queue.current).length);
    const kept = readStored("localStorage", KEYS.list(id));
    if (kept?.items && kept.staffId === staffId) {
      version.current = kept.version || "";
      serverItems.current = kept.items;
      setStockTake(kept.stockTake);
      showList();
    }

    const catchUp = async () => {
      await latest.current.sendWaiting();
      await latest.current.loadList();
    };
    const onOffline = () => setOnline(false);
    const whenVisible = () => document.visibilityState === "visible" && catchUp();
    catchUp();
    window.addEventListener("online", catchUp);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", whenVisible);
    const refresh = setInterval(whenVisible, REFRESH_EVERY_MS);
    const retry = setInterval(() => latest.current.sendWaiting(), RETRY_EVERY_MS);
    return () => {
      window.removeEventListener("online", catchUp);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", whenVisible);
      clearInterval(refresh);
      clearInterval(retry);
    };
  }, [token, id, staffId, showList]);

  /** Signs in for this count. Throws the reason when it does not work. */
  const signIn = useCallback(
    async (member, pin) => {
      const data = await request("/api/stock-take/mobile/auth", {
        method: "POST",
        body: JSON.stringify({ stockTakeId: id, staffId: member, pin }),
      });
      const next = {
        token: data.token,
        staffId: String(data.staff._id),
        staffName: data.staff.name,
        seesSystem: Boolean(data.seesSystemQty),
      };
      writeStored("sessionStorage", KEYS.session(id), next);
      setMessage(null);
      setSession(next);
    },
    [id]
  );

  /** Puts counts on lines ([[itemId, { countedQty }]] or [[itemId, { clear: true }]]) and sends them. */
  const saveCounts = useCallback(
    (entries) => {
      const at = new Date().toISOString();
      const next = { ...queue.current };
      for (const [itemId, entry] of entries) {
        const known = serverItems.current?.find((item) => String(item._id) === String(itemId));
        next[itemId] = { ...entry, at, by: session?.staffName, seen: known?.countedAt || null };
      }
      queue.current = next;
      queueChanged();
      sendWaiting();
    },
    [session, queueChanged, sendWaiting]
  );

  /** Asks the server for a barcode the phone does not know: the ids of its lines. */
  const askForBarcode = useCallback(
    async (barcode) => {
      try {
        const data = await request(`${url}&barcode=${encodeURIComponent(barcode)}`, { token });
        return (data.itemIds || []).map(String);
      } catch (error) {
        failed(error, { quiet: true });
        return [];
      }
    },
    [url, token, failed]
  );

  /** Hands the counted products to the manager. Throws `half` when packs are missing a side. */
  const sendToManager = useCallback(
    async (zeroMissing) => {
      const data = await request(`/api/stock-take/mobile/send?id=${id}`, {
        token,
        method: "POST",
        body: JSON.stringify({ zeroMissing }),
      });
      if (data.whole) setClosed(true);
      else await loadList({ fresh: true });
      return data;
    },
    [id, token, loadList]
  );

  return {
    ready,
    session,
    stockTake,
    items,
    online,
    closed,
    sending,
    waiting,
    loadError,
    message,
    setMessage,
    isWaiting: (itemId) => Boolean(queue.current[itemId]),
    signIn,
    signOut,
    loadList,
    sendWaiting,
    saveCounts,
    askForBarcode,
    sendToManager,
    failed,
  };
}

/** The staff who can sign in to a count, and which count it is. */
export const loadCounters = (id) => request(`/api/stock-take/mobile/auth?stockTakeId=${encodeURIComponent(id)}`);
