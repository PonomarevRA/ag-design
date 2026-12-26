import { createButtonIcon } from "./button-icons.js";
import { createMenu } from "./menu.js";
import { createButton } from "./primitives.js";

/** Unknown catalog keys fall back to a label; explicitly supplied custom glyphs stay literal. */
function createToolbarButton({ document, label, icon, iconSource, iconOnly, disabled, onClick }) {
  const useIcon = iconSource === "catalog" && icon && !createButtonIcon(document, icon)
    ? undefined
    : icon;
  return createButton({
    document, label, icon: useIcon, variant: "quiet",
    iconOnly: Boolean(useIcon) && (iconOnly ?? true), disabled, onClick,
  });
}

/** Prepare inline actions and labelled overflow before replacing the current command group. */
function buildCommands(document, actions, visibleCount, overflowLabel) {
  if (!Number.isInteger(visibleCount) || visibleCount < 0)
    throw new RangeError("Toolbar visibleActionCount must be a non-negative integer");
  const inline = [];
  const hidden = [];
  const menuItems = [];
  for (const [index, action] of actions.entries()) {
    const key = action.id ?? index;
    const button = createToolbarButton({ ...action, document });
    button.dataset.agToolbarAction = String(key);
    if (index < visibleCount) {
      inline.push({ key, element: button });
      continue;
    }
    hidden.push(key);
    menuItems.push({
      id: `command-${index}`,
      label: action.label,
      disabled: button.disabled,
      // Preserve the native button click contract for existing toolbar callbacks.
      onSelect: () => button.click(),
    });
  }
  if (!menuItems.length) return { inline, overflow: [], menu: null };
  const menu = createMenu({ document, label: overflowLabel, items: menuItems });
  const elements = menu.element.querySelectorAll("[data-menu-item]");
  const overflow = hidden.map((key, index) => {
    const element = elements[index];
    element.dataset.agToolbarAction = String(key);
    return { key, element };
  });
  return { inline, overflow, menu };
}

/** Preserve a focused command by identity when it survives a context update. */
function restoreCommandFocus(previous, next, focused) {
  if (!previous) return;
  const popupItem = previous.overflow.find(({ element }) => element === focused);
  const focusedAction = popupItem ?? previous.inline.find(({ element }) => element === focused);
  if (!focusedAction && previous.menu?.trigger !== focused) return;

  const inlineItem = next.inline.find(({ key }) => key === focusedAction?.key);
  if (inlineItem && !inlineItem.element.disabled) {
    inlineItem.element.focus();
    return;
  }
  const overflowItem = next.overflow.find(({ key }) => key === focusedAction?.key);
  if (popupItem && overflowItem) {
    next.menu.open();
    overflowItem.element.focus();
    return;
  }
  if (next.menu) {
    next.menu.trigger.focus();
    return;
  }
  next.inline.find(({ element }) => !element.disabled)?.element.focus();
}

/** Build the web fallback for a contextual native toolbar. The host owns real OS controls, history and command capabilities. */
export function createWindowToolbar({
  document = globalThis.document,
  title,
  identity = "",
  onBack,
  onForward,
  onToggleLeft,
  onToggleRight,
  actions = [],
  visibleActionCount = 6,
  overflowLabel,
  leftExpanded,
  rightExpanded,
} = {}) {
  const root = document.createElement("header");
  root.className = "ag-window-toolbar";
  root.dataset.agComponent = "window-toolbar";
  root.setAttribute(
    "aria-label",
    identity ? `${identity}: панель окна` : "Панель окна",
  );
  const navigation = document.createElement("div");
  navigation.className = "ag-window-toolbar__navigation";
  const back = createToolbarButton({
    document,
    label: "Назад",
    icon: "back",
    iconOnly: true,
    disabled: true,
    onClick: onBack,
  });
  const forward = createToolbarButton({
    document,
    label: "Вперёд",
    icon: "forward",
    iconOnly: true,
    disabled: true,
    onClick: onForward,
  });
  back.dataset.agWindowCommand = "back";
  forward.dataset.agWindowCommand = "forward";
  navigation.append(back, forward);
  const left = onToggleLeft
    ? createToolbarButton({
        document, label: "Левая панель", icon: "panel-left", iconOnly: true, onClick: onToggleLeft,
      })
    : null;
  if (left) navigation.append(left);
  const heading = document.createElement("strong");
  heading.className = "ag-window-toolbar__title";
  const commands = document.createElement("div");
  commands.className = "ag-window-toolbar__actions";
  const right = onToggleRight
    ? createToolbarButton({
        document,
        label: "Правая панель",
        icon: "panel-right",
        iconOnly: true,
        onClick: onToggleRight,
      })
    : null;
  root.append(navigation, heading, commands);
  if (right) root.append(right);
  let current;
  let usesDefaultTitle = title === undefined;
  /** Keep icon tooltips and accessible names in sync without rewriting host content. */
  function localizeButton(button, label) {
    if (!button) return;
    if (button.title !== label) button.title = label;
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
  }
  /** The product reports real panel visibility, including changes made outside the toolbar. */
  function syncExpanded(button, expanded) {
    if (!button) return;
    if (typeof expanded === "boolean") button.setAttribute("aria-expanded", String(expanded));
    else button.removeAttribute("aria-expanded");
  }
  /** Translate only built-in labels, leaving the focused command and its popup mounted. */
  function refreshLocaleContent(context) {
    const label = identity
      ? context.t("window.identity", { name: identity })
      : context.t("window.toolbar");
    if (root.getAttribute("aria-label") !== label) root.setAttribute("aria-label", label);
    localizeButton(back, context.t("window.back"));
    localizeButton(forward, context.t("window.forward"));
    localizeButton(left, context.t("window.left"));
    localizeButton(right, context.t("window.right"));
    if (usesDefaultTitle) {
      const overview = context.t("window.overview");
      if (heading.title !== overview) heading.title = overview;
      if (heading.textContent !== overview) heading.textContent = overview;
    }
    const trigger = current?.menu?.trigger;
    if (trigger && overflowLabel === undefined) {
      const more = context.t("window.more");
      if (trigger.textContent !== more) trigger.textContent = more;
    }
  }
  let visibleCount = visibleActionCount;
  /** Render contextual command state; labels cannot execute code or replace the application's navigation history. */
  function setContext({
    title: nextTitle = title,
    canBack = false,
    canForward = false,
    actions: nextActions = actions,
    visibleActionCount: nextVisibleCount = visibleCount,
    leftExpanded: nextLeft = leftExpanded,
    rightExpanded: nextRight = rightExpanded,
  } = {}) {
    const next = buildCommands(document, nextActions, nextVisibleCount, overflowLabel ?? "Другие команды");
    const previous = current;
    const focused = document.activeElement;
    usesDefaultTitle = nextTitle === undefined;
    heading.textContent = String(nextTitle ?? "Обзор").slice(0, 256);
    heading.title = heading.textContent;
    leftExpanded = nextLeft;
    rightExpanded = nextRight;
    syncExpanded(left, leftExpanded);
    syncExpanded(right, rightExpanded);
    back.disabled = !onBack || !canBack;
    forward.disabled = !onForward || !canForward;
    root.classList.toggle("ag-window-toolbar--overflow", nextActions.length > 0);
    previous?.menu?.dispose();
    commands.replaceChildren(...next.inline.map(({ element }) => element));
    if (next.menu) commands.append(next.menu.element);
    visibleCount = nextVisibleCount;
    current = next;
    restoreCommandFocus(previous, next, focused);
  }
  setContext();
  return {
    element: root,
    setContext,
    refreshLocaleContent,
    /** Release document and viewport listeners owned by the optional overflow menu. */
    dispose() {
      current?.menu?.dispose();
      current = undefined;
      commands.replaceChildren();
      root.remove();
    },
  };
}
