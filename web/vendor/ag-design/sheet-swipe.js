/** Track a downward gesture from the sheet grip, leaving the scrollable body to the browser. */
export function bindSheetSwipe(panel, close) {
  const handle = panel.ownerDocument.createElement("span");
  handle.className = "ag-mobile-nav__grip";
  handle.setAttribute("aria-hidden", "true");
  panel.querySelector(".ag-popup__header").prepend(handle);
  let tracking;

  /** Track one primary pointer, even when it leaves the grip. */
  function start(event) {
    if (!event.isPrimary || event.button !== 0 || tracking) return;
    tracking = { id: event.pointerId, x: event.clientX, y: event.clientY };
    handle.setPointerCapture(event.pointerId);
    panel.dataset.swipeActive = "";
  }

  /** Recognize only downward motion with a dominant vertical axis. */
  function downward(event) {
    const y = event.clientY - tracking.y;
    return y > Math.abs(event.clientX - tracking.x) ? y : 0;
  }

  /** Move the sheet with the finger on devices that allow motion. */
  function move(event) {
    if (event.pointerId !== tracking?.id) return;
    panel.style.setProperty("--ag-sheet-offset", `${downward(event)}px`);
  }

  /** Reset visual state before releasing capture, including after Escape or disposal. */
  function reset() {
    const id = tracking?.id;
    tracking = undefined;
    delete panel.dataset.swipeActive;
    panel.style.removeProperty("--ag-sheet-offset");
    if (id !== undefined && handle.hasPointerCapture(id))
      handle.releasePointerCapture(id);
  }

  /** Dismiss after a deliberate swipe; cancellation and short drags leave the sheet open. */
  function finish(event) {
    if (event.pointerId !== tracking?.id) return;
    const dismiss = event.type === "pointerup" && downward(event) >= 72;
    reset();
    if (dismiss) close();
  }

  const finishEvents = ["pointerup", "pointercancel", "lostpointercapture"];
  handle.addEventListener("pointerdown", start);
  handle.addEventListener("pointermove", move);
  for (const type of finishEvents) handle.addEventListener(type, finish);
  panel.addEventListener("close", reset);

  return {
    reset,
    /** Release capture and all listeners owned by this sheet. */
    dispose() {
      reset();
      handle.removeEventListener("pointerdown", start);
      handle.removeEventListener("pointermove", move);
      for (const type of finishEvents) handle.removeEventListener(type, finish);
      panel.removeEventListener("close", reset);
    },
  };
}
