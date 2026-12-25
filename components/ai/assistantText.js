/**
 * Shows an answer written in simple markdown: paragraphs, "- " and "1. " lists, **bold**.
 * Nothing in it is treated as HTML.
 */

function inline(text) {
  return String(text || "")
    .split("**")
    .map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : <span key={index}>{part}</span>));
}

export function renderAssistantText(text) {
  const blocks = [];
  let list = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={`list-${blocks.length}`} className={`${list.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>
        {list.items.map((item, index) => (
          <li key={index}>{inline(item)}</li>
        ))}
      </Tag>
    );
    list = null;
  };
  String(text || "")
    .split("\n")
    .forEach((raw, index) => {
      const line = raw.trim();
      if (!line) return flush();
      const ordered = line.match(/^\d+[.)]\s+(.*)$/);
      const bullet = line.match(/^[-*•]\s+(.*)$/);
      if (ordered || bullet) {
        if (list && list.ordered !== Boolean(ordered)) flush();
        if (!list) list = { ordered: Boolean(ordered), items: [] };
        list.items.push((ordered || bullet)[1]);
        return;
      }
      flush();
      blocks.push(<p key={`p-${index}`}>{inline(line.replace(/^#+\s*/, ""))}</p>);
    });
  flush();
  return blocks;
}
