import { copyFor, item } from "./run-dom.js";

const en = {
  label: "Time range",
  start: "Start",
  end: "End",
  position: "Position",
};
const ru = {
  label: "Диапазон времени",
  start: "Начало",
  end: "Конец",
  position: "Позиция",
};

/** Check integer millisecond bounds and selection without changing mounted inputs. */
function checkRange(bounds, value) {
  if (
    !Array.isArray(bounds) ||
    bounds.length !== 2 ||
    !Array.isArray(value) ||
    value.length !== 2
  )
    throw new TypeError("Expected [startMs, endMs] pairs");
  const [min, max] = bounds;
  const [start, end] = value;
  for (const number of [min, max, start, end])
    if (!Number.isSafeInteger(number))
      throw new TypeError("Use integer milliseconds");
  if (
    min >= max ||
    min > start ||
    start > end ||
    end > max ||
    !Number.isSafeInteger(max - min)
  )
    throw new RangeError("The time selection must be within increasing bounds");
  return [start, end];
}

/** Select a closed millisecond range. Host formatting supports both timestamps and media offsets. */
export function createTimeRange({
  document = globalThis.document,
  bounds,
  value = bounds,
  formatTime,
  labels,
  onChange,
  position = null,
  stepMs = 1,
} = {}) {
  let range = checkRange(bounds, value);
  let limits = [...bounds];
  if (!Number.isSafeInteger(stepMs) || stepMs < 1)
    throw new TypeError("stepMs must be a positive integer");
  const copy = copyFor(document, en, ru, labels);
  const formatter = new Intl.NumberFormat(
    document.documentElement.lang || "ru",
  );
  const format = formatTime ?? ((value) => `${formatter.format(value)} ms`);
  const element = item(document, "section", "ag-time-range");
  element.setAttribute("aria-label", copy.label);
  const abort = new document.defaultView.AbortController();
  const group = item(document, "div", "ag-time-range__inputs");
  const marker = item(document, "p", "ag-engineering-muted");
  const controls = [];
  let disposed = false;
  for (const [index, label] of [copy.start, copy.end].entries()) {
    const field = item(document, "label", "ag-time-range__field");
    const heading = item(document, "span", "ag-engineering-header");
    const display = item(document, "output", "");
    const slider = item(document, "input", "ag-time-range__slider");
    slider.type = "range";
    slider.step = "any";
    slider.setAttribute("aria-label", label);
    heading.append(item(document, "span", "", label), display);
    field.append(heading, slider);
    group.append(field);
    controls.push({ display, slider });
    slider.addEventListener(
      "input",
      () => change(index, Math.round(Number(slider.value)), "input"),
      { signal: abort.signal },
    );
    slider.addEventListener("keydown", (event) => keyboard(event, index), {
      signal: abort.signal,
    });
  }
  element.append(group, marker);

  /** Update visible values and accessible value text on the same native controls. */
  function render() {
    for (const [index, { slider, display }] of controls.entries()) {
      slider.min = String(limits[0]);
      slider.max = String(limits[1]);
      slider.value = String(range[index]);
      display.textContent = format(range[index]);
      slider.setAttribute("aria-valuetext", display.textContent);
    }
    marker.hidden = position === null;
    marker.textContent = marker.hidden
      ? ""
      : `${copy.position} · ${format(position)}`;
  }

  /** Clamp a single handle so it cannot cross the other. */
  function change(index, next, origin) {
    const min = index === 0 ? limits[0] : range[0];
    const max = index === 0 ? range[1] : limits[1];
    const checked = Math.max(min, Math.min(max, next));
    if (checked === range[index]) return render();
    range[index] = checked;
    render();
    onChange?.([...range], origin);
  }

  /** Keep keyboard moves integral, including precise media steps and range boundaries. */
  function keyboard(event, index) {
    let next;
    if (event.key === "Home") next = limits[0];
    else if (event.key === "End") next = limits[1];
    else {
      const direction = {
        ArrowLeft: -1,
        ArrowDown: -1,
        ArrowRight: 1,
        ArrowUp: 1,
        PageDown: -10,
        PageUp: 10,
      }[event.key];
      if (direction === undefined) return;
      next = range[index] + direction * stepMs;
    }
    event.preventDefault();
    change(index, next, "keyboard");
  }

  /** Commit a complete host update after validating the bounds, selection and optional playhead. */
  function update({
    bounds: nextBounds = limits,
    value: nextValue = range,
    position: nextPosition = position,
  } = {}) {
    if (disposed) return;
    const checked = checkRange(nextBounds, nextValue);
    if (
      nextPosition !== null &&
      (!Number.isSafeInteger(nextPosition) ||
        nextPosition < nextBounds[0] ||
        nextPosition > nextBounds[1])
    )
      throw new RangeError("Position must be within time range bounds");
    limits = [...nextBounds];
    range = checked;
    position = nextPosition;
    render();
  }

  /** Remove listeners and prevent late host updates. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    abort.abort();
    onChange = undefined;
    element.remove();
  }

  update();
  return {
    element,
    update,
    dispose,
    get value() {
      return [...range];
    },
  };
}
