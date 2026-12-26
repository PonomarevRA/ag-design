import { createButton } from "./primitives.js";
import { copyFor, indexed, item, recordId } from "./run-dom.js";

const en = {
  label: "Steps",
  previous: "Previous",
  next: "Next",
  play: "Play",
  pause: "Pause",
  pick: "Choose step",
  empty: "No steps",
  position: (at, total) => `${at} of ${total}`,
};
const ru = {
  label: "Шаги",
  previous: "Назад",
  next: "Дальше",
  play: "Воспроизвести",
  pause: "Пауза",
  pick: "Выбрать шаг",
  empty: "Нет шагов",
  position: (at, total) => `${at} из ${total}`,
};

/** Navigate at most 200 ordered steps. Playback is opt-in and advances only the local selection. */
export function createStepPlayer({
  document = globalThis.document,
  steps = [],
  selectedId,
  intervalMs = 1000,
  allowPlayback = true,
  labels,
  onSelect,
} = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs < 100 || intervalMs > 60000)
    throw new RangeError("Playback interval must be 100–60000 ms");
  const copy = copyFor(document, en, ru, labels);
  const view = document.defaultView;
  const signal = new view.AbortController();
  const motion = view.matchMedia?.("(prefers-reduced-motion: reduce)");
  const element = item(document, "section", "ag-step-player");
  element.setAttribute("aria-label", copy.label);
  const previous = createButton({
    document,
    label: copy.previous,
    variant: "quiet",
  });
  const next = createButton({ document, label: copy.next, variant: "quiet" });
  const play = createButton({ document, label: copy.play });
  const playText = play.querySelector(".ag-nav__label");
  const select = item(document, "select", "ag-engineering-input");
  select.setAttribute("aria-label", copy.pick);
  const position = item(document, "span", "ag-engineering-muted");
  position.setAttribute("role", "status");
  element.append(previous, select, next, position, play);
  let ordered = [],
    indexes = new Map(),
    active = -1,
    clock = null,
    disposed = false;

  /** Keep button boundaries and the same select element through updates. */
  function render() {
    const last = ordered.length - 1;
    previous.disabled = active <= 0;
    next.disabled = active < 0 || active >= last;
    select.disabled = active < 0;
    select.selectedIndex = active;
    play.hidden = !allowPlayback || Boolean(motion?.matches);
    play.disabled = active < 0 || (clock === null && active >= last);
    playText.textContent = clock === null ? copy.play : copy.pause;
    position.textContent =
      active < 0 ? copy.empty : copy.position(active + 1, ordered.length);
  }

  /** Stop the one owned interval, including after hiding or enabling reduced motion. */
  function pause() {
    if (clock !== null) view.clearInterval(clock);
    clock = null;
    if (!disposed) render();
  }

  /** Update selection without invoking the host callback for programmatic changes. */
  function selectId(id, origin = null) {
    const at = indexes.get(id);
    if (disposed || at === undefined || at === active) return false;
    active = at;
    if (active === ordered.length - 1) pause();
    else render();
    if (origin) onSelect?.(id, origin);
    return true;
  }

  /** Move relative to the displayed position, without wrapping at either boundary. */
  function advance(delta, origin) {
    const step = ordered[active + delta];
    if (step) selectId(step.id, origin);
  }

  /** Validate replacement before resetting the timer or rebuilding the menu. */
  function setSteps(rows, current = ordered[active]?.id) {
    if (disposed) return;
    const byId = indexed(rows, 200, (step) => {
      if (
        typeof step?.label !== "string" ||
        !step.label.trim() ||
        step.label.length > 300
      )
        throw new TypeError("A bounded step label is required");
      return { id: recordId(step.id), label: step.label };
    });
    pause();
    ordered = Array.from(byId.values());
    indexes = new Map();
    const menu = document.createDocumentFragment();
    for (const [index, step] of ordered.entries()) {
      indexes.set(step.id, index);
      const option = item(document, "option", "", step.label);
      option.value = step.id;
      menu.append(option);
    }
    active = indexes.get(current) ?? (ordered.length ? 0 : -1);
    select.replaceChildren(menu);
    render();
  }

  /** Toggle bounded playback at the user's request. The interval ends with the final step. */
  function toggle() {
    if (clock !== null) return pause();
    if (play.disabled || play.hidden || document.hidden) return;
    clock = view.setInterval(() => advance(1, "playback"), intervalMs);
    render();
  }

  /** Release timer, observers and event handlers before detaching the control. */
  function dispose() {
    if (disposed) return;
    disposed = true;
    pause();
    signal.abort();
    motion?.removeEventListener?.("change", pause);
    onSelect = undefined;
    ordered = [];
    indexes.clear();
    element.remove();
  }

  setSteps(steps, selectedId);
  const options = { signal: signal.signal };
  previous.addEventListener("click", () => advance(-1, "previous"), options);
  next.addEventListener("click", () => advance(1, "next"), options);
  select.addEventListener(
    "change",
    () => selectId(select.value, "selection"),
    options,
  );
  play.addEventListener("click", toggle, options);
  document.addEventListener("visibilitychange", pause, options);
  motion?.addEventListener?.("change", pause);
  return {
    element,
    setSteps,
    select: selectId,
    pause,
    dispose,
    get selectedId() {
      return ordered[active]?.id ?? null;
    },
  };
}
