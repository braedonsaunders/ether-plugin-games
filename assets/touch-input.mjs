// The EmulatorJS pad sets the core's current input state. Preserve a short
// tap until the core has run a frame with the button down.
export function keepShortTouchPresses(overlay, manager) {
  const presses = new Map();
  const targetFor = event => event.target?.closest('.ejs_virtualGamepad_button, .ejs_dpad_main');

  function clear(target) {
    const press = presses.get(target);
    if (press?.frameRequest !== undefined) cancelAnimationFrame(press.frameRequest);
    presses.delete(target);
    return press;
  }

  overlay.addEventListener('touchstart', event => {
    const target = targetFor(event);
    if (!target) return;
    clear(target);
    presses.set(target, { frame: manager.getFrameNum() });
  }, true);

  overlay.addEventListener('touchcancel', event => clear(targetFor(event)), true);

  overlay.addEventListener('touchend', event => {
    // Redispatching the event invokes the stock pad handler with its original touch data.
    if (!event.isTrusted) return;
    const target = targetFor(event);
    const press = presses.get(target);
    if (!press || manager.getFrameNum() !== press.frame) {
      clear(target);
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    if (press.release) return;
    const eventTarget = event.target;
    press.release = () => eventTarget.dispatchEvent(event);
    const wait = () => {
      if (manager.getFrameNum() === press.frame) {
        press.frameRequest = requestAnimationFrame(wait);
        return;
      }
      clear(target);
      press.release();
    };
    press.frameRequest = requestAnimationFrame(wait);
  }, { capture: true, passive: false });

  return () => {
    for (const target of presses.keys()) clear(target)?.release?.();
  };
}
