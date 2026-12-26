import { copyFor, indexed, item, recordId } from "./run-dom.js";

const en = {
  label: "Activity",
  empty: "No days",
  missing: "No data",
  date: "Day",
  count: "Count",
};
const ru = {
  label: "Активность",
  empty: "Нет дней",
  missing: "Нет данных",
  date: "День",
  count: "Количество",
};
const dayMs = 86400000;

/** Interpret a host-bucketed civil day at UTC midnight, retaining the exact date key. */
function civilDate(id) {
  const checked = recordId(id);
  const time = Date.parse(checked + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(checked) ||
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== checked
  )
    throw new TypeError("Use a valid YYYY-MM-DD calendar day");
  return time;
}

/** Fill a bounded civil-date range so an omitted day never becomes a counted zero. */
function calendarDays(rows) {
  const supplied = indexed(rows, 371, (day) => {
    const time = civilDate(day?.date);
    if (
      day.count !== null &&
      (!Number.isSafeInteger(day.count) || day.count < 0)
    )
      throw new TypeError("A day count must be a nonnegative integer or null");
    return { id: day.date, time, count: day.count };
  });
  if (!supplied.size) return [];
  const times = Array.from(supplied.values(), (day) => day.time);
  const first = Math.min(...times);
  const last = Math.max(...times);
  if (last - first >= dayMs * 371)
    throw new RangeError("At most 371 calendar days");
  const days = [];
  for (let time = first; time <= last; time += dayMs) {
    const id = new Date(time).toISOString().slice(0, 10);
    days.push(supplied.get(id) ?? { id, time, count: null });
  }
  return days;
}

/** Show exact host-bucketed day counts and select a civil date from a keyboard-accessible calendar. */
export function createActivityCalendar({
  document = globalThis.document,
  days = [],
  selectedDate,
  timeZone = "UTC",
  locale,
  labels,
  onSelect,
} = {}) {
  const copy = copyFor(document, en, ru, labels);
  const language = locale || document.documentElement.lang || "ru";
  new Intl.DateTimeFormat(language, { timeZone });
  const date = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const dayName = new Intl.DateTimeFormat(language, {
    weekday: "short",
    timeZone: "UTC",
  });
  const month = new Intl.DateTimeFormat(language, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const number = new Intl.NumberFormat(language);
  const element = item(document, "section", "ag-activity-calendar");
  element.setAttribute("aria-label", copy.label);
  const table = item(document, "table", "ag-activity-calendar__table");
  const summary = item(document, "p", "ag-engineering-muted");
  summary.setAttribute("role", "status");
  const caption = item(document, "caption", "");
  const months = item(document, "span", "ag-activity-calendar__months");
  const zone = item(document, "small", "ag-activity-calendar__zone", timeZone);
  caption.append(months, zone);
  const head = table.createTHead().insertRow();
  for (let i = 0; i < 7; i++) {
    const name = item(
      document,
      "th",
      "",
      dayName.format(Date.UTC(2024, 0, i + 1)),
    );
    name.scope = "col";
    head.append(name);
  }
  table.prepend(caption);
  const body = table.createTBody();
  element.append(table, summary);
  const abort = new document.defaultView.AbortController();
  let ordered = [],
    buttons = new Map(),
    active = null,
    disposed = false;

  /** Move the roving tab stop and report the exact selected day on user activation. */
  function select(id, origin = null) {
    const entry = buttons.get(id);
    if (disposed || !entry) return false;
    const previous = buttons.get(active);
    if (previous) {
      previous.button.tabIndex = -1;
      previous.button.removeAttribute("aria-current");
    }
    active = id;
    entry.button.tabIndex = 0;
    entry.button.setAttribute("aria-current", "date");
    summary.textContent = entry.button.getAttribute("aria-label");
    if (origin) {
      entry.button.focus();
      onSelect?.({ date: id, count: entry.day.count, timeZone });
    }
    return true;
  }

  /** Render Monday-first weeks and preserve the selected date across data refreshes. */
  function setDays(input, current = active) {
    if (disposed) return;
    const next = calendarDays(input);
    const hadFocus = table.contains(document.activeElement);
    ordered = next;
    buttons = new Map();
    active = null;
    body.replaceChildren();
    table.hidden = !ordered.length;
    summary.textContent = copy.empty;
    if (!ordered.length) return;
    const startMonth = month.format(ordered[0].time);
    const endMonth = month.format(ordered[ordered.length - 1].time);
    months.textContent =
      startMonth === endMonth ? startMonth : `${startMonth} – ${endMonth}`;
    const positive = ordered.reduce(
      (max, day) => Math.max(max, day.count ?? 0),
      0,
    );
    const offset = (new Date(ordered[0].time).getUTCDay() + 6) % 7;
    const cells = Math.ceil((offset + ordered.length) / 7) * 7;
    for (let i = 0; i < cells; i++) {
      if (i % 7 === 0) body.insertRow();
      const cell = body.rows[body.rows.length - 1].insertCell();
      const day = ordered[i - offset];
      if (!day) continue;
      const button = item(
        document,
        "button",
        "ag-activity-calendar__day",
        number.format(new Date(day.time).getUTCDate()),
      );
      button.type = "button";
      button.tabIndex = -1;
      button.dataset.date = day.id;
      button.dataset.level =
        day.count === null
          ? "missing"
          : String(positive ? Math.ceil((4 * day.count) / positive) : 0);
      const amount =
        day.count === null
          ? copy.missing
          : `${copy.count} ${number.format(day.count)}`;
      button.setAttribute("aria-label", `${date.format(day.time)} · ${amount}`);
      cell.append(button);
      buttons.set(day.id, { button, day, index: i - offset });
    }
    select(buttons.has(current) ? current : ordered[0].id);
    if (hadFocus) buttons.get(active).button.focus();
  }

  /** Arrow keys move by day or week, clamped to the displayed range. */
  function keyboard(event) {
    const entry = buttons.get(event.target.dataset?.date);
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      event.key
    ];
    if (!entry || delta === undefined) return;
    event.preventDefault();
    const index = Math.max(
      0,
      Math.min(ordered.length - 1, entry.index + delta),
    );
    select(ordered[index].id, "keyboard");
  }

  /** Release input handlers and remove the calendar. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    abort.abort();
    buttons.clear();
    ordered = [];
    onSelect = undefined;
    element.replaceChildren();
    element.remove();
  }

  body.addEventListener(
    "click",
    (event) => {
      const id = event.target.closest("button[data-date]")?.dataset.date;
      if (id) select(id, "pointer");
    },
    { signal: abort.signal },
  );
  body.addEventListener("keydown", keyboard, { signal: abort.signal });
  setDays(days, selectedDate);
  return {
    element,
    setDays,
    select,
    dispose,
    get selectedDate() {
      return active;
    },
  };
}
