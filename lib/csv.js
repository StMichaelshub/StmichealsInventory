/** One value. A name that starts like a formula gets a mark in front, so a spreadsheet does not run it. */
function cell(value) {
  const text = String(value ?? "");
  const safe = /^[=+\-@]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** A CSV file from rows of values. Every value is quoted, so commas and quotes in names are safe. */
export function toCsv(rows) {
  return rows.map((row) => row.map(cell).join(",")).join("\r\n");
}

/** Saves rows as a CSV file. The mark at the start tells Excel to read ₦ and accents correctly. */
export function downloadCsv(filename, rows) {
  const url = URL.createObjectURL(new Blob(["\ufeff", toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
