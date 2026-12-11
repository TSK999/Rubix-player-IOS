import { create } from 'zustand';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { usePlayback } from '../../stores/playback';
import { useApp } from '../../stores/app';
import { defaultAudioPreferences } from '../../types/audio';
import { rubixClient } from './client';
import { useRubixAccount } from './auth';
import { deviceIdentity, linkedServer, platform, capabilities } from './identity';
import { CLIENT_VERSION } from './config';
import { useListening } from './listening';
import {
  applyLocalCommand,
  applyTransferredState,
  verifyDestination,
  pauseLocal,
  resumeLocal,
} from './localPlayer';
import { confirmedHandoff } from './handoff';
import {
  CommandLedger,
  makeCommand,
  validateCommand,
  validState,
  validPresence,
  safeTrack,
  UUID,
  type ConnectState,
  type ConnectCommand,
  type DevicePresence,
  type CommandAck,
  type CommandType,
} from './protocol';
import type { DeviceRow, Json } from './database.types';
export const useConnect = create<{
  status:
    | 'signed-out'
    | 'connecting'
    | 'online'
    | 'offline'
    | 'deployment-required'
    | 'another-tab'
    | 'revoked';
  devices: DevicePresence[];
  registered: DeviceRow[];
  states: Record<string, ConnectState>;
  target: string | null;
  pending: number;
  error: string | null;
}>(() => ({
  status: 'signed-out',
  devices: [],
  registered: [],
  states: {},
  target: null,
  pending: 0,
  error: null,
}));
let runtime: ConnectRuntime | null = null;
class ConnectRuntime {
  private channel: RealtimeChannel | null = null;
  private ledger = new CommandLedger();
  private pending = new Map<
    string,
    {
      resolve: (ack: CommandAck) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private prepares = new Map<
    string,
    { source: string; session: string; expires: number; committed: boolean }
  >();
  private processing = Promise.resolve();
  private epoch = crypto.randomUUID();
  private revision = 0;
  private idleSession = crypto.randomUUID();
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  private lastState = 0;
  private lastPersist = 0;
  private lastQueueFingerprint = '';
  private lastFingerprint = '';
  private epochs = new Map<string, Set<string>>();
  readonly device = deviceIdentity();
  constructor(
    readonly user: string,
    private accessToken: string,
  ) {}
  private presence(): DevicePresence {
    return {
      deviceId: this.device,
      name: localStorage.getItem('rubix.player.device-name') || `Rubix ${platform()}`,
      platform: platform(),
      version: CLIENT_VERSION,
      capabilities: capabilities(),
      serverId: linkedServer(this.user),
    };
  }
  snapshot(): ConnectState {
    const state = usePlayback.getState(),
      preferences = useApp.getState().snapshot?.preferences.audio ?? defaultAudioPreferences(),
      listening = useListening.getState();
    if (state.queue.length > 2000)
      throw Error('Connect supports queues of up to 2,000 tracks. The local queue is preserved.');
    const queue = state.queue.map((e) => safeTrack(e.track));
    const result: ConnectState = {
      version: 1,
      deviceId: this.device,
      serverId: linkedServer(this.user)!,
      playbackSessionId: state.playbackSessionId ?? this.idleSession,
      epoch: this.epoch,
      revision: ++this.revision,
      timestamp: Date.now(),
      track: queue[state.index] ?? null,
      queue,
      index: state.index,
      position: state.time,
      duration: state.duration,
      status: state.status,
      volume: state.volume,
      shuffle: state.shuffle,
      repeat: state.repeat,
      audio: {
        speed: preferences.speed,
        preservePitch: preferences.preservePitch,
        eqEnabled: preferences.eqEnabled,
        gains: preferences.gains,
        preamp: preferences.preamp,
        preset: preferences.preset,
        reverbEnabled: preferences.reverbEnabled,
        reverbMix: preferences.reverbMix,
        reverbPreset: preferences.reverbPreset,
      },
      listenedSeconds:
        listening.playbackSessionId === state.playbackSessionId ? listening.total : 0,
      scrobbleStatus: listening.scrobble,
    };
    if (!validState(result))
      throw Error(
        'Connect state exceeds its 240 KB payload limit or contains unsupported metadata. Shorten the queue to use Connect.',
      );
    return result;
  }
  async start() {
    useConnect.setState({ status: 'connecting', error: null });
    try {
      const record = {
        user_id: this.user,
        device_id: this.device,
        name: this.presence().name,
        platform: platform(),
        client_version: CLIENT_VERSION,
        capabilities: capabilities() as Json,
        last_seen_at: new Date().toISOString(),
      };
      const { error } = await rubixClient()
        .from('player_devices')
        .upsert(record, { onConflict: 'user_id,device_id' });
      if (error) {
        useConnect.setState({
          status: 'deployment-required',
          error:
            'Rubix Connect backend is unavailable. Apply the Lovable deployment package, or check account/device access.',
        });
        return;
      }
      if (this.stopped) return;
      await rubixClient().realtime.setAuth(this.accessToken);
      this.channel = rubixClient().channel(`connect:user:${this.user}`, {
        config: {
          private: true,
          broadcast: { ack: true, self: false },
          presence: { key: this.device },
        },
      });
      this.channel
        .on('presence', { event: 'sync' }, () => this.syncPresence())
        .on('broadcast', { event: 'player_command' }, ({ payload }) => {
          this.processing = this.processing.catch(() => {}).then(() => this.receive(payload));
        })
        .on('broadcast', { event: 'player_ack' }, ({ payload }) => this.ack(payload))
        .on('broadcast', { event: 'player_state' }, ({ payload }) => this.receiveState(payload))
        .on('broadcast', { event: 'player_progress' }, ({ payload }) =>
          this.receiveProgress(payload),
        )
        .subscribe((status) => {
          if (this.stopped) return;
          if (status === 'SUBSCRIBED') {
            useConnect.setState({ status: 'online', error: null });
            void this.channel
              ?.track(this.presence())
              .then(() => this.publish(true, true))
              .catch(() => {});
            void this.refreshDevices().catch(() => {});
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED')
            useConnect.setState({
              status: 'offline',
              error: 'Connect disconnected. Local music is still available.',
            });
        });
      this.timer = setInterval(() => {
        if (useConnect.getState().status !== 'online') return;
        void this.publish().catch(() => {});
        if (Date.now() - this.lastPersist >= 30000) {
          this.lastPersist = Date.now();
          void this.heartbeat().catch(() => {});
        }
      }, 1000);
    } catch {
      if (!this.stopped)
        useConnect.setState({
          status: 'offline',
          error: 'Rubix Connect could not connect. Local music is still available.',
        });
    }
  }
  private syncPresence() {
    if (!this.channel) return;
    const values = (Object.values(this.channel.presenceState()).flat() as unknown[])
      .filter(validPresence)
      .filter((d) => d.deviceId !== this.device);
    const previousDevices = new Set(useConnect.getState().devices.map((d) => d.deviceId));
    const devices = [...new Map(values.map((d) => [d.deviceId, d])).values()];
    useConnect.setState((s) => ({
      devices,
      target: devices.some((d) => d.deviceId === s.target) ? s.target : null,
      states: Object.fromEntries(
        Object.entries(s.states).filter(([id]) => devices.some((d) => d.deviceId === id)),
      ),
    }));
    for (const device of devices)
      if (!previousDevices.has(device.deviceId) || !useConnect.getState().states[device.deviceId])
        void this.send(device.deviceId, 'state_request', {}, null).catch(() => {});
  }
  private receiveState(value: unknown) {
    if (
      !validState(value) ||
      value.deviceId === this.device ||
      !useConnect.getState().devices.some((d) => d.deviceId === value.deviceId)
    )
      return;
    const previous = useConnect.getState().states[value.deviceId];
    if (previous?.epoch === value.epoch && previous.revision >= value.revision) return;
    const seen = this.epochs.get(value.deviceId) ?? new Set<string>();
    if (previous && previous.epoch !== value.epoch) {
      seen.add(previous.epoch);
      if (seen.has(value.epoch)) return;
    }
    this.epochs.set(value.deviceId, seen);
    useConnect.setState((s) => ({ states: { ...s.states, [value.deviceId]: value } }));
  }
  private receiveProgress(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const delta = value as Record<string, unknown>;
    if ('queue' in delta || 'track' in delta || typeof delta.deviceId !== 'string') return;
    const previous = useConnect.getState().states[delta.deviceId];
    if (
      !previous ||
      previous.playbackSessionId !== delta.playbackSessionId ||
      previous.epoch !== delta.epoch
    ) {
      if (useConnect.getState().devices.some((d) => d.deviceId === delta.deviceId))
        void this.send(delta.deviceId, 'state_request', {}, null).catch(() => {});
      return;
    }
    this.receiveState({ ...previous, ...delta });
  }
  private ack(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const ack = value as CommandAck;
    const pending = this.pending.get(ack.commandId);
    if (
      !pending ||
      ack.version !== 1 ||
      ack.targetDeviceId !== this.device ||
      typeof ack.ok !== 'boolean'
    )
      return;
    // ACK must originate from the exact selected target, checked in pending closure below.
    pending.resolve(ack);
  }
  async send(
    target: string,
    type: CommandType,
    payload: Record<string, unknown> = {},
    session: string | null = useConnect.getState().states[target]?.playbackSessionId ?? null,
  ) {
    if (!this.channel || useConnect.getState().status !== 'online')
      throw Error('Connect is offline.');
    const peer = useConnect.getState().devices.find((d) => d.deviceId === target);
    if (!peer) throw Error('The target device is offline.');
    const command = makeCommand(this.device, target, type, payload, session);
    if (this.pending.size >= 32) throw Error('Too many pending Connect commands.');
    const result = new Promise<CommandAck>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(command.id);
        useConnect.setState({ pending: this.pending.size });
        reject(Error('The target did not acknowledge the command. Its outcome is unconfirmed.'));
      }, 14000);
      this.pending.set(command.id, {
        timer,
        reject,
        resolve: (ack) => {
          if (ack.sourceDeviceId !== target) return;
          clearTimeout(timer);
          this.pending.delete(command.id);
          useConnect.setState({ pending: this.pending.size });
          if (ack.ok) resolve(ack);
          else reject(Error(ack.error ?? 'The target rejected this command.'));
        },
      });
      useConnect.setState({ pending: this.pending.size });
    });
    void this.channel
      .send({ type: 'broadcast', event: 'player_command', payload: command })
      .then((status) => {
        // A server Broadcast ACK is not a playback ACK. Only player_ack resolves the promise.
        if (status !== 'ok') {
          const item = this.pending.get(command.id);
          if (item) {
            clearTimeout(item.timer);
            this.pending.delete(command.id);
            useConnect.setState({ pending: this.pending.size });
            item.reject(Error('Connect could not deliver the command.'));
          }
        }
      })
      .catch(() => {});
    return result;
  }
  private async receive(value: unknown) {
    if (this.stopped) return;
    let command: ConnectCommand;
    try {
      command = validateCommand(value, this.device);
    } catch {
      return;
    }
    if (!useConnect.getState().devices.some((d) => d.deviceId === command.sourceDeviceId)) return;
    const ack = await this.ledger.run(command, async () => {
      try {
        if (command.expiresAt < Date.now()) throw Error('Command expired before execution.');
        const authorized = await this.authorized(command.sourceDeviceId);
        if (!authorized) throw Error('Device has been revoked.');
        if (command.type === 'state_request') await this.publish(true, true);
        else if (command.type === 'handoff_prepare') {
          const state = command.payload.state as ConnectState;
          if (state.deviceId !== command.sourceDeviceId) throw Error('Handoff source mismatch.');
          await verifyDestination(state);
          if (['playing', 'loading'].includes(usePlayback.getState().status))
            throw Error('The destination is already playing. Pause it before transferring.');
          if (this.prepares.size >= 16) this.prepares.delete(this.prepares.keys().next().value!);
          this.prepares.set(command.payload.transferId as string, {
            source: command.sourceDeviceId,
            session: state.playbackSessionId,
            expires: Date.now() + 30000,
            committed: false,
          });
        } else if (command.type === 'handoff_commit') {
          const state = command.payload.state as ConnectState,
            prepared = this.prepares.get(command.payload.transferId as string);
          if (
            !prepared ||
            prepared.source !== command.sourceDeviceId ||
            prepared.session !== state.playbackSessionId ||
            prepared.expires < Date.now() ||
            prepared.committed
          )
            throw Error('Handoff preparation expired.');
          prepared.committed = true;
          await applyTransferredState(state);
        } else if (command.type === 'handoff_cancel') {
          const prepared = this.prepares.get(command.payload.transferId as string);
          if (prepared && prepared.source === command.sourceDeviceId) {
            if (prepared.committed) await pauseLocal();
            this.prepares.delete(command.payload.transferId as string);
          } else
            throw Error(
              'Transfer receipt is unavailable. Check the target before resuming the source.',
            );
        } else await applyLocalCommand(command);
        await this.publish(true);
        return {
          version: 1 as const,
          commandId: command.id,
          sourceDeviceId: this.device,
          targetDeviceId: command.sourceDeviceId,
          ok: true,
          revision: this.revision,
        };
      } catch (error) {
        return {
          version: 1 as const,
          commandId: command.id,
          sourceDeviceId: this.device,
          targetDeviceId: command.sourceDeviceId,
          ok: false,
          error: error instanceof Error ? error.message : 'Command failed.',
          revision: this.revision,
        };
      }
    });
    if (!this.stopped)
      await this.channel?.send({ type: 'broadcast', event: 'player_ack', payload: ack });
  }
  private async authorized(source: string) {
    const { data, error } = await rubixClient()
      .from('player_devices')
      .select('device_id,revoked_at')
      .eq('user_id', this.user)
      .in('device_id', [source, this.device]);
    return !error && data?.length === 2 && data.every((d) => !d.revoked_at);
  }
  async publish(force = false, full = false) {
    if (this.stopped || !this.channel || !linkedServer(this.user)) return;
    let state: ConnectState;
    try {
      state = this.snapshot();
    } catch (error) {
      useConnect.setState({
        error: error instanceof Error ? error.message : 'Connect could not publish this queue.',
      });
      return;
    }
    const fingerprint = JSON.stringify({
      ...state,
      position: 0,
      timestamp: 0,
      revision: 0,
      listenedSeconds: 0,
    });
    const changed = fingerprint !== this.lastFingerprint,
      now = Date.now();
    if (!force && ((!changed && now - this.lastState < 5000) || now - this.lastState < 500)) return;
    this.lastState = now;
    this.lastFingerprint = fingerprint;
    const queueFingerprint = JSON.stringify({
      queue: state.queue,
      index: state.index,
      track: state.track,
      serverId: state.serverId,
      session: state.playbackSessionId,
      epoch: state.epoch,
    });
    if (full || queueFingerprint !== this.lastQueueFingerprint) {
      this.lastQueueFingerprint = queueFingerprint;
      await this.channel.send({ type: 'broadcast', event: 'player_state', payload: state });
    } else {
      const { queue: _queue, track: _track, ...progress } = state;
      await this.channel.send({ type: 'broadcast', event: 'player_progress', payload: progress });
    }
  }
  async refreshDevices() {
    const { data, error } = await rubixClient()
      .from('player_devices')
      .select('*')
      .eq('user_id', this.user);
    if (!this.stopped && !error) useConnect.setState({ registered: data ?? [] });
  }
  private async heartbeat() {
    const { data, error } = await rubixClient()
      .from('player_devices')
      .select('revoked_at')
      .eq('user_id', this.user)
      .eq('device_id', this.device)
      .maybeSingle();
    if (this.stopped) return;
    if (error || !data || data.revoked_at) {
      await this.stop();
      useConnect.setState({
        status: 'revoked',
        error: 'Connect device access is unavailable or revoked. Sign in again to restore access.',
      });
      return;
    }
    const { error: updateError } = await rubixClient()
      .from('player_devices')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('user_id', this.user)
      .eq('device_id', this.device);
    if (updateError) throw updateError;
    await this.refreshDevices();
    if (linkedServer(this.user)) {
      const state = this.snapshot();
      await rubixClient()
        .from('player_playback_state')
        .upsert(
          {
            user_id: this.user,
            device_id: this.device,
            server_id: state.serverId,
            playback_session_id: state.playbackSessionId,
            revision: state.revision,
            state: state as unknown as Json,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,device_id' },
        );
    }
  }
  async token(value: string) {
    this.accessToken = value;
    await rubixClient().realtime.setAuth(value);
  }
  async transfer(target: string) {
    await confirmedHandoff({
      snapshot: () => this.snapshot(),
      pause: pauseLocal,
      resume: resumeLocal,
      send: (type, payload) => this.send(target, type, payload, null),
    });
  }
  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error('Connect session ended.'));
    }
    this.pending.clear();
    if (this.channel) await rubixClient().removeChannel(this.channel);
    this.channel = null;
    useConnect.setState({ devices: [], states: {}, target: null, pending: 0 });
  }
}
export function selectPlaybackTarget(target: string | null) {
  useConnect.setState({ target, error: null });
}
export async function sendRemote(type: CommandType, payload: Record<string, unknown> = {}) {
  const target = useConnect.getState().target;
  if (!runtime || !target) throw Error('Select an online playback device.');
  return runtime.send(target, type, payload);
}
export async function transferToDevice(target: string) {
  if (!runtime) throw Error('Connect is unavailable.');
  await runtime.transfer(target);
  selectPlaybackTarget(target);
}
export async function revokeDevice(target: string) {
  if (!UUID.test(target)) throw Error('Invalid device.');
  const { error } = await rubixClient().rpc('player_revoke_device', { target_device_id: target });
  if (error) throw Error('Device access could not be revoked.');
  await runtime?.refreshDevices();
}
export function startRubixConnect() {
  let disposed = false,
    release: (() => void) | undefined,
    currentUser: string | null = null,
    version = 0;
  let transition = Promise.resolve();
  const update = () => {
    const session = useRubixAccount.getState().session;
    if (session?.user.id === currentUser && runtime) {
      void runtime.token(session.access_token).catch(() => {});
      return;
    }
    const stamp = ++version;
    transition = transition
      .catch(() => {})
      .then(async () => {
        release?.();
        release = undefined;
        await runtime?.stop();
        runtime = null;
        currentUser = session?.user.id ?? null;
        if (disposed || stamp !== version) return;
        useConnect.setState({ registered: [], status: session ? 'connecting' : 'signed-out' });
        if (!session) return;
        const run = async () => {
          if (disposed || stamp !== version) return;
          runtime = new ConnectRuntime(session.user.id, session.access_token);
          await runtime.start();
        };
        if (platform() === 'web' && navigator.locks) {
          void navigator.locks.request(
            `rubix-connect:${deviceIdentity()}`,
            { ifAvailable: true },
            async (lock) => {
              if (!lock) {
                useConnect.setState({
                  status: 'another-tab',
                  error: 'Connect is active in another Rubix tab.',
                });
                return;
              }
              if (disposed || stamp !== version) return;
              const held = new Promise<void>((resolve) => {
                release = resolve;
              });
              await run();
              await held;
            },
          );
        } else await run();
      });
  };
  const off = useRubixAccount.subscribe(update);
  update();
  const relink = () => {
    version++;
    currentUser = null;
    update();
  };
  window.addEventListener('rubix:server-link', relink);
  return () => {
    disposed = true;
    version++;
    off();
    window.removeEventListener('rubix:server-link', relink);
    release?.();
    void runtime?.stop();
    runtime = null;
  };
}
