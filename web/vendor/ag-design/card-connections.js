/**
 * Две опоры на 1/3 и 2/3 пролёта. Боковые порты задают горизонтальные
 * касательные, верхние/нижние — вертикальные, свободные связи следуют прямой.
 * offset смещает обе опоры для общего коридора; промежуточного узла в центре нет.
 */
export function connectionControls(
  from,
  to,
  { axis = "horizontal", offset = { x: 0, y: 0 } } = {},
) {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const first = { x: from.x + dx / 3, y: from.y + dy / 3 };
  const second = { x: from.x + (2 * dx) / 3, y: from.y + (2 * dy) / 3 };
  if (axis === "horizontal") {
    first.y = from.y;
    second.y = to.y;
  } else if (axis === "vertical") {
    first.x = from.x;
    second.x = to.x;
  }
  for (const point of [first, second]) {
    point.x += offset.x;
    point.y += offset.y;
  }
  return [first, second];
}

/** Одна кубическая связь сохраняет порты и непрерывный изгиб без выравнивания в середине. */
export function connectionCurve(from, to, options) {
  const [first, second] = connectionControls(from, to, options);
  return `M ${from.x} ${from.y} C ${first.x} ${first.y} ${second.x} ${second.y} ${to.x} ${to.y}`;
}

/** Project scaled board boxes into the SVG's local CSS pixels. */
function boardBoxes(container, cards, bounds) {
  const width = container.offsetWidth || bounds.width || 1;
  const height = container.offsetHeight || bounds.height || 1;
  const ratio = width / (bounds.width || width);
  const boxes = new Map();
  for (const [id, card] of cards) {
    const box = card.getBoundingClientRect();
    boxes.set(id, {
      x: (box.left + box.width / 2 - bounds.left) * ratio,
      top: (box.top - bounds.top) * ratio,
      bottom: (box.bottom - bounds.top) * ratio,
    });
  }
  return { boxes, width, height };
}

/** Link lower and upper ports, taking the side gutter when another card occupies the intervening row. */
function downwardPath(source, target, { boxes, width }) {
  const start = source.bottom;
  const end = target.top;
  for (const box of boxes.values()) {
    if (box === source || box === target) continue;
    if (box.top >= end - 1 || box.bottom <= start + 1) continue;
    const gutter = width - 6;
    const offset = Math.min(8, Math.max(0, (end - start) / 3));
    return `M ${source.x} ${start} V ${start + offset} H ${gutter} V ${end - offset} H ${target.x} V ${end}`;
  }
  if (Math.abs(target.x - source.x) < 1)
    return `M ${source.x} ${start} L ${target.x} ${end}`;
  // Keep the fork in the gap below the source, above any destination labels.
  const junction = start + Math.min(10, Math.max(0, (end - start) / 2));
  return `M ${source.x} ${start} V ${junction} H ${target.x} V ${end}`;
}

/** Retain the side ports and cubic tangents used by existing card graphs. */
function sidePath(source, target, host, self) {
  const a = source.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  const leftToRight = b.left + b.width / 2 >= a.left + a.width / 2;
  const from = {
    x: (leftToRight ? a.right : a.left) - host.left,
    y: a.top + a.height / 2 - host.top,
  };
  const to = {
    x: (leftToRight ? b.left : b.right) - host.left,
    y: b.top + b.height / 2 - host.top,
  };
  if (self) {
    return `M ${from.x} ${from.y} C ${from.x + 80} ${from.y - 70} ${from.x + 80} ${from.y + 70} ${from.x} ${from.y + 8}`;
  }
  return connectionCurve(from, to, { axis: "horizontal" });
}

let routingSequence = 0;

/** Connect supplied cards. Downward routing uses ordered rows and reserves a side gutter for skipped rows. */
export function createCardConnections({
  container,
  cards,
  edges,
  onSelect = () => {},
  routing = "sides",
  showList = true,
} = {}) {
  if (
    !container ||
    !(cards instanceof Map) ||
    !Array.isArray(edges) ||
    edges.length > 200
  )
    throw new TypeError(
      "Container, card map and at most 200 real edges required",
    );
  const document = container.ownerDocument,
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("ag-card-connections");
  svg.setAttribute("aria-hidden", "true");
  const description = document.createElement("div");
  description.className = "ag-card-connections__list";
  description.setAttribute("aria-label", "Связи карточек");
  const id = `ag-card-arrow-${++routingSequence}`;
  const defs = document.createElementNS(svg.namespaceURI, "defs");
  const marker = document.createElementNS(svg.namespaceURI, "marker");
  marker.setAttribute("id", id);
  marker.setAttribute("viewBox", "0 0 10 10");
  marker.setAttribute("refX", "9");
  marker.setAttribute("refY", "5");
  marker.setAttribute("markerWidth", "5");
  marker.setAttribute("markerHeight", "5");
  marker.setAttribute("orient", "auto-start-reverse");
  const tip = document.createElementNS(svg.namespaceURI, "path");
  tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
  marker.append(tip);
  defs.append(marker);
  svg.append(defs);
  const known = [],
    unknown = [];
  for (const edge of edges) {
    if (!cards.has(edge.from) || !cards.has(edge.to)) {
      unknown.push(edge);
      continue;
    }
    known.push(edge);
  }
  container.prepend(svg);
  if (showList) container.append(description);
  for (const edge of showList ? known : []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ag-button ag-button--quiet";
    button.textContent = edge.label || `${edge.from} → ${edge.to}`;
    button.addEventListener("click", () => onSelect(edge));
    description.append(button);
  }
  /** Convert current card boxes to local CSS coordinates; no invisible nodes or inferred dependencies are inserted. */
  function update() {
    svg
      .querySelectorAll(".ag-card-connection")
      .forEach((node) => node.remove());
    const host = container.getBoundingClientRect();
    // A newly mounted editor is measured by ResizeObserver once it has real boxes.
    if (routing === "downward" && (!host.width || !host.height)) return;
    const board =
      routing === "downward" ? boardBoxes(container, cards, host) : null;
    svg.setAttribute(
      "viewBox",
      `0 0 ${Math.max(1, board?.width ?? host.width)} ${Math.max(1, board?.height ?? host.height)}`,
    );
    for (const edge of known) {
      const line = document.createElementNS(svg.namespaceURI, "path");
      line.classList.add("ag-card-connection");
      line.dataset.kind = edge.kind || "directed";
      if (board) {
        line.dataset.from = edge.from;
        line.dataset.to = edge.to;
      }
      const path = board
        ? downwardPath(
            board.boxes.get(edge.from),
            board.boxes.get(edge.to),
            board,
          )
        : sidePath(
            cards.get(edge.from),
            cards.get(edge.to),
            host,
            edge.from === edge.to,
          );
      line.setAttribute("d", path);
      if (edge.kind !== "related")
        line.setAttribute("marker-end", `url(#${id})`);
      svg.append(line);
    }
  }
  const view = document.defaultView;
  const resize = new (
    view.ResizeObserver ||
    class {
      observe() {}
      disconnect() {}
    }
  )(update);
  resize.observe(container);
  for (const key of new Set(known.flatMap((edge) => [edge.from, edge.to])))
    resize.observe(cards.get(key));
  view.addEventListener("resize", update);
  update();
  return {
    element: svg,
    unknownCount: unknown.length,
    update,
    dispose() {
      resize.disconnect();
      view.removeEventListener("resize", update);
      description.remove();
      svg.remove();
    },
  };
}
