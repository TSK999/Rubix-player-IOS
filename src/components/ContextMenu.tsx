import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { messageOf, useApp } from '../stores/app';

export interface MenuAction {
  label: string;
  icon: ReactNode;
  action: () => void | Promise<void>;
  danger?: boolean;
}
export function ContextMenu({
  x,
  y,
  actions,
  close,
}: {
  x: number;
  y: number;
  actions: MenuAction[];
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = ref.current?.querySelector('button');
    first?.focus();
    const dismiss = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const buttons = Array.from(ref.current?.querySelectorAll('button') ?? []);
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[
          (index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length
        ]?.focus();
      }
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', key);
    };
  }, [close]);
  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - 238)),
        top: Math.max(8, Math.min(y, window.innerHeight - actions.length * 38 - 16)),
      }}
    >
      {actions.map((action) => (
        <button
          role="menuitem"
          key={action.label}
          className={action.danger ? 'danger-text' : ''}
          onClick={() => {
            close();
            Promise.resolve()
              .then(action.action)
              .catch((error) => useApp.getState().notify(messageOf(error)));
          }}
        >
          {action.icon}
          {action.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
