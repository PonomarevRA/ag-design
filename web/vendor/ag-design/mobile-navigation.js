import { bindOutsideMenuClick } from "./mobile-navigation-dismiss.js";
import { applyControlGeometry } from "./geometry.js";
import { createButton, createPopup } from "./primitives.js";
import { bindSheetSwipe } from "./sheet-swipe.js";

let sequence = 0;
const variants = new Set(["disclosure", "drawer", "sheet"]);

/** Accept site-relative URLs and HTTP(S) destinations, keeping executable schemes out of anchors. */
function navigationHref(value) {
  if (
    typeof value !== "string" ||
    !value ||
    /[\s\\\u0000-\u001f\u007f]/u.test(value)
  )
    throw new TypeError("Navigation links need a valid URL");
  const { protocol } = new URL(value, "https://navigation.invalid/");
  if (protocol !== "https:" && protocol !== "http:")
    throw new TypeError("Navigation links need an HTTP(S) or relative URL");
  return value;
}

/** Build a labelled landmark with real destination links and one host-owned current page. */
function createLinks(document, label, items) {
  const navigation = document.createElement("nav");
  navigation.className = "ag-mobile-nav__links";
  navigation.setAttribute("aria-label", label);
  const list = document.createElement("ul");
  const links = new Map();
  for (const { id, label: name, href } of items) {
    if (!id || !name?.trim() || links.has(id))
      throw new TypeError(
        "Navigation links need unique IDs and visible labels",
      );
    const link = document.createElement("a");
    link.href = navigationHref(href);
    link.textContent = name;
    const row = document.createElement("li");
    row.append(link);
    list.append(row);
    links.set(id, link);
  }
  navigation.append(list);
  return { navigation, links };
}

/**
 * Create a compact disclosure or a modal drawer/sheet for page navigation.
 * The host supplies routes and owns aria-current, including after client-side navigation.
 */
export function createMobileNavigation({
  document = globalThis.document,
  items = [],
  currentId,
  variant = "disclosure",
  swipeToClose = false,
  label = document.documentElement.lang.toLowerCase().startsWith("en")
    ? "Navigation"
    : "Навигация",
} = {}) {
  if (
    !variants.has(variant) ||
    typeof label !== "string" ||
    !label.trim() ||
    !Array.isArray(items) ||
    !items.length
  )
    throw new TypeError(
      "A labelled mobile navigation with a supported variant and links is required",
    );

  const panelId = `ag-mobile-nav-${++sequence}`;
  const { navigation, links } = createLinks(document, label, items);
  const element = document.createElement("div");
  element.className = "ag-mobile-nav";
  element.dataset.variant = variant;
  const trigger = createButton({
    document,
    label,
    variant: "quiet",
    density: "touch",
    icon: "hamburger",
    iconOnly: true,
  });
  trigger.classList.add("ag-mobile-nav__trigger");
  trigger.setAttribute("aria-controls", panelId);
  trigger.setAttribute("aria-expanded", "false");

  const modal = variant !== "disclosure";
  const panel = modal
    ? createPopup({ document, id: panelId, title: label, content: navigation })
    : navigation;
  panel.id = panelId;
  panel.classList.add("ag-mobile-nav__panel");
  if (modal) {
    trigger.setAttribute("aria-haspopup", "dialog");
    // The dialog keeps its accessible name through aria-labelledby.
    panel.querySelector(".ag-popup__header h2").hidden = true;
    const closeButton = panel.querySelector(".ag-popup__header button");
    applyControlGeometry(closeButton, { density: "touch" });
    closeButton.style.minWidth = closeButton.style.minHeight;
    closeButton.autofocus = true;
  } else {
    panel.hidden = true;
  }
  element.append(trigger, panel);

  /** Read the browser-owned state before syncing the trigger or toggling the panel. */
  const isOpen = () => (modal ? panel.open : !panel.hidden);
  let stopOutsideClick;

  /** Keep the trigger in sync and release listeners when the native dialog closes. */
  function syncTrigger() {
    const open = isOpen();
    trigger.setAttribute("aria-expanded", String(open));
    if (!open) {
      stopOutsideClick?.();
      stopOutsideClick = undefined;
    }
  }

  /** A dialog backdrop retargets events to the dialog, so use its actual bounds. */
  function isOutside(event) {
    if (!modal)
      return !element.contains(
        document.elementFromPoint(event.clientX, event.clientY),
      );
    const { left, top, right, bottom } = panel.getBoundingClientRect();
    return (
      event.clientX < left ||
      event.clientX >= right ||
      event.clientY < top ||
      event.clientY >= bottom
    );
  }

  const swipe =
    variant === "sheet" && swipeToClose ? bindSheetSwipe(panel, close) : null;

  /** Close on explicit dismissal or ordinary navigation; native dialogs restore focus. */
  function close(restoreFocus = true) {
    if (!isOpen()) return;
    swipe?.reset();
    if (modal) panel.close();
    else {
      panel.hidden = true;
      if (restoreFocus) trigger.focus();
    }
    syncTrigger();
  }

  /** Keep disclosure focus on its toggle and give modal focus to its own close control. */
  function toggle() {
    if (isOpen()) return close();
    if (modal) panel.showModal();
    else panel.hidden = false;
    stopOutsideClick?.();
    stopOutsideClick = bindOutsideMenuClick({
      document,
      isOutside,
      // Preserve focus when the outside press has already focused a different control.
      dismiss(event) {
        if (modal) {
          // Touch click retargeting can choose a nearby link inside the dialog.
          event.preventDefault();
          event.stopPropagation();
        }
        close(panel.contains(document.activeElement));
      },
    });
    syncTrigger();
  }

  /** Escape dismisses only the non-modal variant; the browser handles native dialogs. */
  function onKeyDown(event) {
    if (event.key !== "Escape" || !isOpen() || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  /** Preserve modified clicks and browser link actions such as opening in a new tab. */
  function onLinkClick(event) {
    if (
      event.button === 0 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.target.closest("a")
    )
      close();
  }

  /** Mark the committed route independently of whether the menu is open. */
  function setCurrent(id) {
    for (const [key, link] of links) {
      if (key === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  trigger.addEventListener("click", toggle);
  navigation.addEventListener("click", onLinkClick);
  if (modal) panel.addEventListener("close", syncTrigger);
  else element.addEventListener("keydown", onKeyDown);
  setCurrent(currentId);

  return {
    element,
    setCurrent,
    close: () => close(),
    /** Release only this instance's listeners and any open top-layer surface. */
    dispose() {
      close(false);
      swipe?.dispose();
      syncTrigger();
      trigger.removeEventListener("click", toggle);
      navigation.removeEventListener("click", onLinkClick);
      panel.removeEventListener("close", syncTrigger);
      element.removeEventListener("keydown", onKeyDown);
    },
  };
}
