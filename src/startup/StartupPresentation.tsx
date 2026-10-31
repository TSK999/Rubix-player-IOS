import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { STARTUP_MESSAGES, type StartupPhase } from './state';

/** React owns status/actions; the first-paint branding remains mounted in index.html. */
export function StartupPresentation({
  phase,
  complete,
  detail,
  onRetry,
}: {
  phase: StartupPhase;
  complete: boolean;
  detail: string | null;
  onRetry: () => void;
}) {
  const [entranceComplete, setEntranceComplete] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const screen = document.getElementById('startup-screen');
  const status = document.getElementById('startup-status');
  const actions = document.getElementById('startup-actions');

  useLayoutEffect(() => {
    window.__RUBIX_STARTUP_ATTACHED__ = true;
    window.dispatchEvent(new Event('rubix:startup-attached'));
    status?.querySelector('[data-startup-placeholder]')?.remove();
    actions?.querySelector('[data-startup-reload]')?.remove();
    const root = document.getElementById('root');
    if (root && screen) root.inert = true;
    return () => {
      if (root) root.inert = false;
    };
  }, [screen, status, actions]);

  useEffect(() => {
    if (!screen) return;
    let disposed = false;
    const animations = screen.getAnimations?.({ subtree: true }) ?? [];
    const entrance = animations.filter((a) => a.effect?.getTiming().iterations !== Infinity);
    // Wait for actual CSS animation completion, not an artificial startup duration.
    void Promise.allSettled(entrance.map((animation) => animation.finished)).then(() => {
      if (!disposed) setEntranceComplete(true);
    });
    return () => {
      disposed = true;
    };
  }, [screen]);

  useEffect(() => {
    if (!screen) return;
    screen.dataset.outcome = phase === 'error' ? 'error' : complete ? 'complete' : 'loading';
    if (actions)
      actions.hidden =
        phase !== 'error' && !['connection-unavailable', 'library-unavailable'].includes(phase);
  }, [screen, actions, phase, complete]);

  useEffect(() => {
    if (!entranceComplete || !complete || leaving) return;
    const warning = ['connection-unavailable', 'library-unavailable'].includes(phase);
    // Presentation only: let a real failure remain readable before showing the
    // existing disconnected/library error UI. This never advances a work phase.
    const timer = setTimeout(() => setLeaving(true), warning ? 1200 : 0);
    return () => clearTimeout(timer);
  }, [entranceComplete, complete, phase, leaving]);

  useEffect(() => {
    if (!leaving || !screen) return;
    const root = document.getElementById('root');
    if (root) root.inert = false;
    document.documentElement.classList.remove('rubix-starting');
    document.documentElement.style.backgroundColor = 'var(--rubix-bg)';
    screen.dataset.exiting = 'true';
    const finish = () => {
      screen.remove();
      setDismissed(true);
    };
    const transitionEnd = (event: TransitionEvent) => {
      if (event.target === screen && event.propertyName === 'opacity') finish();
    };
    screen.addEventListener('transitionend', transitionEnd);
    const timer = setTimeout(
      finish,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400,
    );
    return () => {
      clearTimeout(timer);
      screen.removeEventListener('transitionend', transitionEnd);
    };
  }, [leaving, screen]);

  if (dismissed || !screen || !status || !actions) return null;
  return (
    <>
      {createPortal(
        <span className="startup-status-line" key={phase}>
          {STARTUP_MESSAGES[phase]}
          {detail && <span className="startup-detail">{detail}</span>}
        </span>,
        status,
      )}
      {createPortal(
        phase === 'error' ? (
          <button type="button" onClick={onRetry}>
            Retry startup
          </button>
        ) : (
          complete && (
            <button type="button" onClick={() => entranceComplete && setLeaving(true)}>
              Continue
            </button>
          )
        ),
        actions,
      )}
    </>
  );
}
