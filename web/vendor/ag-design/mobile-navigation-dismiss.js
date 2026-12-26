const clickSlop = 8;

/** Dismiss only on a primary click whose entire gesture stays outside the surface. */
export function bindOutsideMenuClick({ document, isOutside, dismiss }) {
  const listeners = new document.defaultView.AbortController();
  const options = { capture: true, signal: listeners.signal };
  let press;
  let releasedOutside = false;

  /** Start tracking a primary press outside; a second pointer cancels the candidate. */
  function start(event) {
    releasedOutside = false;
    press =
      event.isPrimary && event.button === 0 && isOutside(event)
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
  }

  /** Keep accidental pointer jitter within the click tolerance. */
  function qualifies(event) {
    return (
      press &&
      event.pointerId === press.id &&
      isOutside(event) &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) <= clickSlop
    );
  }

  /** Cancel a drag even if it later returns to the initial position. */
  function move(event) {
    if (press?.id === event.pointerId && !qualifies(event)) press = null;
  }

  /** Save the actual release position, independent of pointer capture retargeting. */
  function finish(event) {
    if (press?.id !== event.pointerId) return;
    releasedOutside = qualifies(event);
    press = null;
  }

  /** Wait for the click so the backdrop still owns its delivery. */
  function click(event) {
    const shouldDismiss = releasedOutside && event.detail > 0;
    cancel();
    if (shouldDismiss) dismiss(event);
  }

  /** Native scroll cancellation and HTML dragging end the click candidate. */
  function cancel() {
    press = null;
    releasedOutside = false;
  }

  document.addEventListener("pointerdown", start, options);
  document.addEventListener("pointermove", move, options);
  document.addEventListener("pointerup", finish, options);
  document.addEventListener("click", click, options);
  document.addEventListener("pointercancel", cancel, options);
  document.addEventListener("dragstart", cancel, options);
  return () => listeners.abort();
}
