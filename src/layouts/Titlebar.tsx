import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import { desktopAvailable } from '../services/navidrome/api';
import { useApp, messageOf } from '../stores/app';

export function Titlebar() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!desktopAvailable) return;
    const window = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void window.isMaximized().then((value) => {
      if (!disposed) setMaximized(value);
    });
    void window
      .onResized(() => {
        void window.isMaximized().then((value) => {
          if (!disposed) setMaximized(value);
        });
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  function action(type: 'minimize' | 'toggleMaximize' | 'close') {
    if (!desktopAvailable) return;
    void getCurrentWindow()
      [type]()
      .catch((error) => useApp.getState().notify(messageOf(error)));
  }
  return (
    <header className="titlebar">
      <div className="titlebar-drag" data-tauri-drag-region>
        <span data-tauri-drag-region>Rubix Player</span>
      </div>
      <div className="window-controls">
        <button aria-label="Minimize window" onClick={() => action('minimize')}>
          <Minus size={14} />
        </button>
        <button
          aria-label={maximized ? 'Restore window' : 'Maximize window'}
          onClick={() => action('toggleMaximize')}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button aria-label="Close window" className="window-close" onClick={() => action('close')}>
          <X size={15} />
        </button>
      </div>
    </header>
  );
}
