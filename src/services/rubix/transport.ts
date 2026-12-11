import { player as local } from '../../services/playback/engine';
import { useConnect, sendRemote } from './connect';
import { useApp } from '../../stores/app';
import type { Track } from '../../types/music';
import { safeTrack } from './protocol';
// All UI transport entry points route through the selected target. Native OS/media-session
// handlers remain attached to the local playback device and are never remote observers.
export const player: typeof local = new Proxy(local, {
  get(object, key: keyof typeof local) {
    const value = Reflect.get(object, key);
    if (typeof value !== 'function') return value;
    return (...args: unknown[]) => {
      const connect = useConnect.getState(),
        remote = connect.target ? connect.states[connect.target] : undefined;
      if (!connect.target) return Reflect.apply(value, object, args);
      const commands: Record<string, () => Promise<unknown>> = {
        toggle: () =>
          sendRemote(
            remote?.status === 'playing' || remote?.status === 'loading' ? 'pause' : 'play',
          ),
        pause: () => sendRemote('pause'),
        resume: () => sendRemote('play'),
        stop: () => sendRemote('pause'),
        next: () => sendRemote('next'),
        previous: () => sendRemote('previous'),
        seek: () => sendRemote('seek', { position: args[0] }),
        setVolume: () => sendRemote('volume', { volume: args[0] }),
        toggleShuffle: () => sendRemote('shuffle', { shuffle: !remote?.shuffle }),
        cycleRepeat: () =>
          sendRemote('repeat', {
            repeat: remote?.repeat === 'off' ? 'all' : remote?.repeat === 'all' ? 'one' : 'off',
          }),
        playTracks: async () => {
          if (!remote) throw Error('Waiting for target playback state.');
          await sendRemote('queue', {
            tracks: (args[0] as Track[]).map(safeTrack),
            index: args[1] ?? 0,
            serverId: remote.serverId,
          });
          await sendRemote('play');
        },
        playIndex: async () => {
          if (!remote) throw Error('Waiting for target playback state.');
          await sendRemote('queue', {
            tracks: remote.queue,
            index: args[0],
            serverId: remote.serverId,
          });
          await sendRemote('play');
        },
      };
      const command = commands[String(key)];
      if (command) {
        void command().catch((e) =>
          useApp.getState().notify(e instanceof Error ? e.message : 'Remote control failed.'),
        );
        return;
      }
      if (['speedSupported'].includes(String(key))) return Reflect.apply(value, object, args);
      useApp.getState().notify('Use the selected device’s Connect controls for this operation.');
    };
  },
});
