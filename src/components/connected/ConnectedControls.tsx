import { create } from 'zustand';
import { UserRound, MonitorSpeaker, BarChart3, X } from 'lucide-react';
import { useRubixAccount } from '../../services/rubix/auth';
import { useConnect } from '../../services/rubix/connect';
import { IconButton } from '../ui';
export const useConnectedUI = create<{ panel: 'account' | 'connect' | null }>(() => ({
  panel: null,
}));
export function ConnectedControls() {
  const profile = useRubixAccount((s) => s.profile),
    status = useConnect((s) => s.status),
    target = useConnect((s) => s.target),
    devices = useConnect((s) => s.devices);
  return (
    <div className="connected-controls">
      <button
        className={`connected-target ${target ? 'active' : ''}`}
        aria-label="Rubix Connect"
        onClick={() => useConnectedUI.setState({ panel: 'connect' })}
      >
        <MonitorSpeaker size={16} />
        <span>{devices.find((d) => d.deviceId === target)?.name ?? 'This device'}</span>
        <i data-status={status} />
      </button>
      <IconButton
        label={profile ? `Rubix account: ${profile.username}` : 'Rubix account'}
        onClick={() => useConnectedUI.setState({ panel: 'account' })}
      >
        <UserRound size={17} />
      </IconButton>
    </div>
  );
}
export function ConnectedDialog({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <div className="connected-backdrop" onClick={() => useConnectedUI.setState({ panel: null })}>
      <section
        className="connected-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') useConnectedUI.setState({ panel: null });
        }}
      >
        <header>
          <h2>{title}</h2>
          <IconButton
            label="Close account and devices"
            onClick={() => useConnectedUI.setState({ panel: null })}
          >
            <X size={18} />
          </IconButton>
        </header>
        {children}
      </section>
    </div>
  );
}
export const StatisticsIcon = BarChart3;
