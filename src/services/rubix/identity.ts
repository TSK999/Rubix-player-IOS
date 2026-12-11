import { UUID, type Capability } from './protocol';
import { desktopAvailable } from '../navidrome/api';
import { useApp } from '../../stores/app';
import { mediaAdapter } from '../../platforms/media';
export const platform = (): 'windows' | 'ios' | 'web' =>
  import.meta.env.VITE_PLATFORM === 'ios' ? 'ios' : desktopAvailable ? 'windows' : 'web';
export function deviceIdentity() {
  const key = 'rubix.player.device.v1';
  const stored = localStorage.getItem(key);
  if (stored && UUID.test(stored)) return stored;
  const id = crypto.randomUUID();
  localStorage.setItem(key, id);
  return id;
}
export function capabilities(): Capability[] {
  const base: Capability[] = ['playback', 'seek', 'queue', 'shuffle', 'repeat', 'speed', 'handoff'];
  if (platform() !== 'web' || mediaAdapter.processing !== false) base.push('volume', 'eq');
  if (platform() !== 'ios' && mediaAdapter.processing !== false) base.push('reverb');
  return base;
}
function mapKey(user: string) {
  const server = useApp.getState().snapshot?.server;
  return server ? `rubix.player.server:${user}:${server.url}:${server.username}` : null;
}
export function linkedServer(user: string) {
  const key = mapKey(user),
    id = key ? localStorage.getItem(key) : null;
  return id && UUID.test(id) ? id : null;
}
export function linkServer(user: string, id: string) {
  const key = mapKey(user);
  if (!key || !UUID.test(id)) throw Error('Connect your music server first.');
  localStorage.setItem(key, id);
  window.dispatchEvent(new Event('rubix:server-link'));
}
