/** Keep keyboard sizing temporary, including when WebKit reports a stale height on blur. */
export function installMobileViewport(app: HTMLElement): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  const root = document.documentElement;
  const probe = document.createElement('div');
  probe.className = 'mobile-viewport-probe';
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);
  let frame: number | undefined;
  let timers: number[] = [];
  let keyboardWasOpen = false;
  let editorWasFocused = false;
  let restoring = false;
  let disposed = false;

  function editor(): HTMLElement | null {
    const element = document.activeElement;
    if (
      !(element instanceof HTMLElement) ||
      (!app.contains(element) && !element.closest('[role="dialog"]'))
    )
      return null;
    if (element instanceof HTMLInputElement) {
      return !element.readOnly &&
        !element.disabled &&
        ![
          'button',
          'checkbox',
          'color',
          'file',
          'hidden',
          'image',
          'radio',
          'range',
          'reset',
          'submit',
        ].includes(element.type)
        ? element
        : null;
    }
    if (element instanceof HTMLTextAreaElement)
      return element.readOnly || element.disabled ? null : element;
    return element.isContentEditable ? element : null;
  }

  function resetDocumentScroll() {
    // Only the outer document: the library/results keep their own scroll position.
    root.scrollTop = 0;
    document.body.scrollTop = 0;
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  }

  function update() {
    frame = undefined;
    if (disposed || document.hidden) return;
    // A smaller visual viewport can also mean pinch zoom. Do not undo user zoom/panning.
    if (Math.abs(viewport!.scale - 1) > 0.02) {
      root.style.removeProperty('--rubix-keyboard-height');
      return;
    }
    const editing = !!editor();
    // This probe never inherits the keyboard override. Do not measure the shortened app.
    const fullHeight = probe.getBoundingClientRect().height || window.innerHeight;
    const height = viewport!.height;
    const keyboard =
      editing && height > 0 && fullHeight - height > Math.max(100, fullHeight * 0.15);
    if (keyboard) {
      root.style.setProperty('--rubix-keyboard-height', `${Math.round(height)}px`);
      restoring = false;
    } else {
      // Blur is authoritative even if visualViewport.height still describes the keyboard.
      root.style.removeProperty('--rubix-keyboard-height');
      if (keyboardWasOpen || (editorWasFocused && !editing)) restoring = true;
      if (restoring) resetDocumentScroll();
    }
    keyboardWasOpen = keyboard;
    editorWasFocused = editing;
  }

  function schedule() {
    if (!disposed && frame === undefined) frame = window.requestAnimationFrame(update);
  }

  function settle() {
    schedule();
    timers.forEach(window.clearTimeout);
    // WebKit may emit resize before updating its dimensions, then scroll again as the
    // keyboard finishes closing. Bounded follow-ups handle that without polling at idle.
    timers = [120, 350, 700].map((delay) => window.setTimeout(schedule, delay));
  }

  function focusOut() {
    restoring = true;
    settle();
  }

  function outsideClick(event: MouseEvent) {
    const input = editor();
    if (input && event.target instanceof Node && !input.contains(event.target)) {
      input.blur();
      settle();
    }
  }

  document.addEventListener('focusin', settle);
  document.addEventListener('focusout', focusOut);
  document.addEventListener('click', outsideClick, true);
  document.addEventListener('visibilitychange', settle);
  window.addEventListener('resize', settle);
  window.addEventListener('orientationchange', settle);
  window.addEventListener('pageshow', settle);
  viewport.addEventListener('resize', settle);
  viewport.addEventListener('scroll', schedule);
  settle();

  return () => {
    disposed = true;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    timers.forEach(window.clearTimeout);
    document.removeEventListener('focusin', settle);
    document.removeEventListener('focusout', focusOut);
    document.removeEventListener('click', outsideClick, true);
    document.removeEventListener('visibilitychange', settle);
    window.removeEventListener('resize', settle);
    window.removeEventListener('orientationchange', settle);
    window.removeEventListener('pageshow', settle);
    viewport.removeEventListener('resize', settle);
    viewport.removeEventListener('scroll', schedule);
    root.style.removeProperty('--rubix-keyboard-height');
    probe.remove();
  };
}
