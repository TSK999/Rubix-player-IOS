import { ConnectedControls } from '../components/connected/ConnectedControls';
import { Home, Search, Library, Settings, ChevronLeft, RefreshCw } from 'lucide-react';
import { IconButton } from '../components/ui';
export type MobileTab = 'home' | 'search' | 'library' | 'settings';

/** Shared touch layout. Platform code owns navigation and real capabilities. */
export function MobileHeader({
  onBack,
  onRefresh,
  canBack = true,
}: {
  onBack: () => void;
  onRefresh?: () => void;
  canBack?: boolean;
}) {
  return (
    <header className="mobile-header">
      <IconButton label="Back" onClick={onBack} disabled={!canBack}>
        <ChevronLeft size={23} />
      </IconButton>
      <span>RUBIX</span>
      <ConnectedControls />
      {onRefresh ? (
        <IconButton label="Refresh library" onClick={onRefresh}>
          <RefreshCw size={19} />
        </IconButton>
      ) : (
        <span aria-hidden="true" />
      )}
    </header>
  );
}
export function MobileNavigation({
  tab,
  onNavigate,
}: {
  tab: MobileTab;
  onNavigate: (tab: MobileTab) => void;
}) {
  return (
    <nav className="mobile-nav" aria-label="Main navigation">
      {(
        [
          ['home', 'Home', Home],
          ['search', 'Search', Search],
          ['library', 'Library', Library],
          ['settings', 'Settings', Settings],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          key={key}
          aria-current={tab === key ? 'page' : undefined}
          onClick={() => onNavigate(key)}
        >
          <Icon size={23} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
