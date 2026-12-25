// Browser side: tell the server a picture was removed from a form.
// The server deletes it from S3 only if no saved record uses it, so a picture that
// is still on the saved product stays until the product is saved without it.
// Fire and forget: the form never waits for this or shows an error for it.

function addressesOf(items, out = new Set()) {
  for (const item of items) {
    if (!item) continue;
    if (Array.isArray(item)) addressesOf(item, out);
    else if (typeof item === "string") {
      if (/^https?:\/\//i.test(item)) out.add(item);
    } else if (typeof item === "object") addressesOf([item.full, item.thumb], out);
  }
  return out;
}

export function discardImages(...items) {
  const urls = [...addressesOf(items)];
  if (urls.length === 0 || typeof fetch !== "function") return;
  fetch("/api/upload", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ urls }),
  }).catch(() => {});
}
