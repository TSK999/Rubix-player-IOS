import { useQuery } from '@tanstack/react-query';
import {
  Album,
  BarChart3,
  ChevronLeft,
  Clock3,
  Heart,
  House,
  ListMusic,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../services/navidrome/api';
import { useApp } from '../stores/app';
import type { Page } from '../types/app';
import { IconButton } from '../components/ui';

const items: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: 'home', label: 'Home', icon: House },
  { page: 'albums', label: 'Albums', icon: Album },
  { page: 'artists', label: 'Artists', icon: Users },
  { page: 'tracks', label: 'Tracks', icon: Music2 },
  { page: 'playlists', label: 'Playlists', icon: ListMusic },
  { page: 'favorites', label: 'Favorites', icon: Heart },
  { page: 'statistics', label: 'Listening statistics', icon: BarChart3 },
  { page: 'recent', label: 'Recently Added', icon: Clock3 },
];
export function Sidebar() {
  const page = useApp((state) => state.route.page);
  const navigate = useApp((state) => state.navigate);
  const collapsed = useApp((state) => !!state.snapshot?.preferences.sidebarCollapsed);
  const server = useApp((state) => state.snapshot?.server);
  const version = useApp((state) => state.snapshot?.version ?? '0.5.0');
  const health = useQuery({
    queryKey: ['connection-health'],
    queryFn: () => api('ping'),
    refetchInterval: 30_000,
    retry: false,
  });
  const select = (target: Page) => {
    navigate({ page: target });
  };
  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      <div className="sidebar-brand">
        <div className="rubix-mark">
          <span />
          <span />
          <span />
          <span />
        </div>
        {!collapsed && <span>Rubix Player</span>}
      </div>
      <button
        className={`nav-search ${page === 'search' ? 'selected' : ''}`}
        aria-label="Search library"
        title={collapsed ? 'Search (Ctrl+K)' : undefined}
        onClick={() => select('search')}
      >
        <Search size={17} />
        {!collapsed && (
          <>
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </>
        )}
      </button>
      {!collapsed && <p className="nav-section-label">Library</p>}
      <nav aria-label="Library">
        {items.map(({ page: target, label, icon: Icon }) => (
          <button
            className={`nav-item ${page === target || (target === 'albums' && page === 'album') || (target === 'artists' && page === 'artist') || (target === 'playlists' && page === 'playlist') ? 'selected' : ''}`}
            title={collapsed ? label : undefined}
            aria-label={label}
            aria-current={page === target ? 'page' : undefined}
            key={target}
            onClick={() => select(target)}
          >
            <Icon size={18} strokeWidth={1.7} />
            {!collapsed && <span>{label}</span>}
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        {!collapsed && (
          <div className="sidebar-server">
            <i className={health.isError ? 'offline' : ''} />
            <div>
              <strong>{health.isError ? 'Server unavailable' : 'Navidrome'}</strong>
              <span>{server?.username}</span>
            </div>
          </div>
        )}
        <button
          className={`nav-item ${page === 'settings' ? 'selected' : ''}`}
          aria-label="Settings"
          title={collapsed ? 'Settings' : undefined}
          onClick={() => select('settings')}
        >
          <Settings2 size={18} />
          {!collapsed && <span>Settings</span>}
        </button>
        <div className="sidebar-collapse">
          <IconButton
            label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => {
              void useApp
                .getState()
                .updatePreferences({ sidebarCollapsed: !collapsed })
                .catch(() => {});
            }}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </IconButton>
          {!collapsed && <span>{version}</span>}
        </div>
      </div>
    </aside>
  );
}
export function BackButton() {
  const back = useApp((state) => state.back);
  const canBack = useApp((state) => !!state.history.length);
  return (
    <IconButton label="Go back" disabled={!canBack} onClick={back}>
      <ChevronLeft size={19} />
    </IconButton>
  );
}
