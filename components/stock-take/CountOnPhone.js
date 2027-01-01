import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCopy, faMobileScreen, faShareNodes, faTimes } from "@fortawesome/free-solid-svg-icons";

const QR_SIZE = 220;

function PhoneDialog({ stockTake, onClose }) {
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [noCode, setNoCode] = useState(false);
  const codeRef = useRef(null);
  const linkRef = useRef(null);

  useEffect(() => {
    const link = `${window.location.origin}/stock-take-mobile/${stockTake._id}`;
    setUrl(link);
    let cancelled = false;
    // Only loaded when the dialog opens: it is a big library
    import("@zxing/library")
      .then(({ BrowserQRCodeSvgWriter }) => {
        if (cancelled || !codeRef.current) return;
        const svg = new BrowserQRCodeSvgWriter().write(link, QR_SIZE, QR_SIZE);
        svg.setAttribute("viewBox", `0 0 ${QR_SIZE} ${QR_SIZE}`);
        codeRef.current.replaceChildren(svg);
      })
      .catch(() => !cancelled && setNoCode(true));
    return () => {
      cancelled = true;
    };
  }, [stockTake._id]);

  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      linkRef.current?.select();
    }
  };

  const share = () => navigator.share({ title: "Stock take", text: `Count stock: ${stockTake.title}`, url }).catch(() => {});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="count-on-phone"
        className="w-full max-w-md rounded-2xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div>
            <h2 id="count-on-phone" className="text-lg font-semibold text-gray-900">Count on a phone</h2>
            <p className="mt-0.5 text-sm text-gray-600">{stockTake.title} · {stockTake.reference}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
            <FontAwesomeIcon icon={faTimes} className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 px-5 py-5">
          {!noCode && (
            <div ref={codeRef} className="mx-auto rounded-lg border border-gray-200 bg-white" style={{ width: QR_SIZE, height: QR_SIZE }} role="img" aria-label="QR code that opens this count" />
          )}
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
            {!noCode && <li>Point the phone&apos;s camera at the code, or send the link below.</li>}
            <li>Choose your name and enter your till PIN.</li>
            <li>Scan or pick products, count them, and send the count to the manager.</li>
          </ol>
          <p className="text-sm text-gray-600">
            Several people can count at once. Only staff who work at {stockTake.locationName}, and admins, can sign in.
          </p>
          <div className="flex gap-2">
            <input ref={linkRef} readOnly value={url} aria-label="Link to this count" onFocus={(event) => event.target.select()} className="form-input min-w-0 flex-1 text-xs" />
            <button type="button" onClick={copy} className="btn-action-primary flex shrink-0 items-center gap-2 text-sm">
              <FontAwesomeIcon icon={faCopy} className="h-3.5 w-3.5" />
              {copied ? "Copied" : "Copy"}
            </button>
            {typeof navigator !== "undefined" && navigator.share && (
              <button type="button" onClick={share} aria-label="Share the link" className="btn-action flex shrink-0 items-center text-sm">
                <FontAwesomeIcon icon={faShareNodes} className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A button that shows how to open an open stock take on a phone: a QR code and its link. */
export default function CountOnPhone({ stockTake, className = "btn-action flex items-center gap-2 text-sm", label = "Count on a phone" }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} className={className} title="Count this stock take on a phone">
        <FontAwesomeIcon icon={faMobileScreen} className="h-3.5 w-3.5" />
        {label}
      </button>
      {isOpen && createPortal(<PhoneDialog stockTake={stockTake} onClose={() => setIsOpen(false)} />, document.body)}
    </>
  );
}
