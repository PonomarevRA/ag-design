/** Build literal DOM using the document that owns the control. */
export function item(document, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Select a default dictionary while allowing a host to supply its own copy. */
export function copyFor(document, english, russian, labels) {
  const language = document.documentElement.lang || "ru";
  return { ...(/^ru(?:-|$)/i.test(language) ? russian : english), ...labels };
}

/** Validate stable, opaque record identifiers before any DOM mutation. */
export function recordId(id) {
  if (typeof id !== "string" || !id.trim() || id.length > 160)
    throw new TypeError(
      "A nonempty record ID of at most 160 characters is required",
    );
  return id;
}

/** Snapshot a short ordered collection and enforce unique addressable IDs. */
export function indexed(rows, limit, normalize) {
  if (!Array.isArray(rows) || rows.length > limit)
    throw new TypeError(`An array with at most ${limit} records is required`);
  const byId = new Map();
  for (const row of rows) {
    const checked = normalize(row);
    if (byId.has(checked.id)) throw new TypeError("Duplicate record ID");
    byId.set(checked.id, checked);
  }
  return byId;
}
