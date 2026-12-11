import type { Track } from '../../types/music';
import type { AudioPreferences } from '../../types/audio';
export const PROTOCOL_VERSION = 1;
export const COMMAND_TTL = 15000;
export const MAX_CONNECT_BYTES = 240000;
export const MAX_CONNECT_QUEUE = 2000;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type Capability =
  | 'playback'
  | 'seek'
  | 'volume'
  | 'queue'
  | 'shuffle'
  | 'repeat'
  | 'speed'
  | 'eq'
  | 'reverb'
  | 'handoff';
export interface DevicePresence {
  deviceId: string;
  name: string;
  platform: 'windows' | 'ios' | 'web';
  version: string;
  capabilities: Capability[];
  serverId: string | null;
}
export interface ConnectState {
  version: 1;
  deviceId: string;
  serverId: string;
  playbackSessionId: string;
  epoch: string;
  revision: number;
  timestamp: number;
  track: Track | null;
  queue: Track[];
  index: number;
  position: number;
  duration: number;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'stopped' | 'error';
  volume: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  audio: Pick<
    AudioPreferences,
    | 'speed'
    | 'preservePitch'
    | 'eqEnabled'
    | 'gains'
    | 'preamp'
    | 'preset'
    | 'reverbEnabled'
    | 'reverbMix'
    | 'reverbPreset'
  >;
  listenedSeconds: number;
  scrobbleStatus: 'pending' | 'submitted' | 'uncertain' | 'ineligible';
}
export type CommandType =
  | 'play'
  | 'pause'
  | 'next'
  | 'previous'
  | 'seek'
  | 'volume'
  | 'shuffle'
  | 'repeat'
  | 'queue'
  | 'speed'
  | 'effects'
  | 'state_request'
  | 'handoff_prepare'
  | 'handoff_commit'
  | 'handoff_cancel';
export interface ConnectCommand {
  version: 1;
  id: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  playbackSessionId: string | null;
  type: CommandType;
  payload: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}
export interface CommandAck {
  version: 1;
  commandId: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  ok: boolean;
  error?: string;
  revision: number;
}
const text = (value: unknown, max = 1024): value is string =>
  typeof value === 'string' && value.length <= max;
const number = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const only = (p: Record<string, unknown>, keys: string[]) =>
  Object.keys(p).every((k) => keys.includes(k));
export function safeTrack(value: Track): Track {
  const result: Track = { id: value.id, title: value.title };
  for (const key of ['artist', 'album', 'albumId', 'artistId', 'coverArt', 'suffix'] as const)
    if (
      (text(value[key]) && !/[:/?#\\]/.test(value[key]!)) ||
      (['artist', 'album'].includes(key) && text(value[key]))
    )
      result[key] = value[key];
  if (number(value.duration, 0, 604800)) result.duration = value.duration;
  if (!validTrack(result)) throw Error('Track metadata is not safe for Connect.');
  return result;
}
export function validTrack(v: unknown): v is Track {
  if (
    !object(v) ||
    !only(v, [
      'id',
      'title',
      'artist',
      'album',
      'albumId',
      'artistId',
      'coverArt',
      'suffix',
      'duration',
    ])
  )
    return false;
  if (!text(v.id) || !v.id || /https?:|[?&#]/i.test(v.id) || !text(v.title)) return false;
  return (
    ['artist', 'album', 'albumId', 'artistId', 'coverArt', 'suffix'].every(
      (k) => v[k] === undefined || text(v[k]),
    ) &&
    ['albumId', 'artistId', 'coverArt', 'suffix'].every(
      (k) => v[k] === undefined || !/[:/?#\\]/.test(v[k] as string),
    ) &&
    (v.duration === undefined || number(v.duration, 0, 604800))
  );
}
export function validAudio(v: unknown): v is ConnectState['audio'] {
  return (
    object(v) &&
    only(v, [
      'speed',
      'preservePitch',
      'eqEnabled',
      'gains',
      'preamp',
      'preset',
      'reverbEnabled',
      'reverbMix',
      'reverbPreset',
    ]) &&
    number(v.speed, 0.5, 1.5) &&
    typeof v.preservePitch === 'boolean' &&
    typeof v.eqEnabled === 'boolean' &&
    Array.isArray(v.gains) &&
    v.gains.length === 10 &&
    v.gains.every((g) => number(g, -12, 12)) &&
    number(v.preamp, -24, 0) &&
    text(v.preset, 100) &&
    typeof v.reverbEnabled === 'boolean' &&
    number(v.reverbMix, 0, 100) &&
    ['room', 'ambient'].includes(String(v.reverbPreset))
  );
}
export function validState(v: unknown): v is ConnectState {
  if (
    !object(v) ||
    new TextEncoder().encode(JSON.stringify(v)).byteLength > MAX_CONNECT_BYTES ||
    !only(v, [
      'version',
      'deviceId',
      'serverId',
      'playbackSessionId',
      'epoch',
      'revision',
      'timestamp',
      'track',
      'queue',
      'index',
      'position',
      'duration',
      'status',
      'volume',
      'shuffle',
      'repeat',
      'audio',
      'listenedSeconds',
      'scrobbleStatus',
    ])
  )
    return false;
  return (
    v.version === 1 &&
    [v.deviceId, v.serverId, v.playbackSessionId, v.epoch].every(
      (id) => text(id, 36) && UUID.test(id),
    ) &&
    number(v.revision, 0, Number.MAX_SAFE_INTEGER) &&
    Number.isInteger(v.revision) &&
    number(v.timestamp, 0, Date.now() + 60000) &&
    (v.track === null || validTrack(v.track)) &&
    Array.isArray(v.queue) &&
    v.queue.length <= MAX_CONNECT_QUEUE &&
    v.queue.every(validTrack) &&
    number(v.index, -1, v.queue.length - 1) &&
    Number.isInteger(v.index) &&
    number(v.position, 0, 604800) &&
    number(v.duration, 0, 604800) &&
    ['idle', 'loading', 'playing', 'paused', 'stopped', 'error'].includes(String(v.status)) &&
    number(v.volume, 0, 1) &&
    typeof v.shuffle === 'boolean' &&
    ['off', 'all', 'one'].includes(String(v.repeat)) &&
    validAudio(v.audio) &&
    number(v.listenedSeconds, 0, 604800) &&
    ['pending', 'submitted', 'uncertain', 'ineligible'].includes(String(v.scrobbleStatus))
  );
}
export function validPresence(v: unknown): v is DevicePresence {
  return (
    object(v) &&
    text(v.deviceId, 36) &&
    UUID.test(v.deviceId) &&
    text(v.name, 100) &&
    ['windows', 'ios', 'web'].includes(String(v.platform)) &&
    text(v.version, 32) &&
    Array.isArray(v.capabilities) &&
    v.capabilities.length <= 20 &&
    v.capabilities.every((c) =>
      [
        'playback',
        'seek',
        'volume',
        'queue',
        'shuffle',
        'repeat',
        'speed',
        'eq',
        'reverb',
        'handoff',
      ].includes(String(c)),
    ) &&
    (v.serverId === null || (text(v.serverId, 36) && UUID.test(v.serverId)))
  );
}
export function validateCommand(value: unknown, target: string, now = Date.now()): ConnectCommand {
  if (
    !object(value) ||
    new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_CONNECT_BYTES ||
    !only(value, [
      'version',
      'id',
      'sourceDeviceId',
      'targetDeviceId',
      'playbackSessionId',
      'type',
      'payload',
      'createdAt',
      'expiresAt',
    ]) ||
    value.version !== 1 ||
    ![value.id, value.sourceDeviceId, value.targetDeviceId].every(
      (id) => text(id, 36) && UUID.test(id),
    ) ||
    value.targetDeviceId !== target ||
    value.sourceDeviceId === target ||
    !(
      value.playbackSessionId === null ||
      (text(value.playbackSessionId, 36) && UUID.test(value.playbackSessionId))
    ) ||
    !number(value.createdAt, now - COMMAND_TTL, now + 5000) ||
    !number(value.expiresAt, now, now + COMMAND_TTL + 5000) ||
    (value.expiresAt as number) - (value.createdAt as number) > COMMAND_TTL ||
    !object(value.payload)
  )
    throw Error('Invalid or expired Connect command.');
  const p = value.payload;
  let valid = false;
  switch (value.type) {
    case 'play':
    case 'pause':
    case 'next':
    case 'previous':
    case 'state_request':
      valid = only(p, []);
      break;
    case 'seek':
      valid = only(p, ['position']) && number(p.position, 0, 604800);
      break;
    case 'volume':
      valid = only(p, ['volume']) && number(p.volume, 0, 1);
      break;
    case 'shuffle':
      valid = only(p, ['shuffle']) && typeof p.shuffle === 'boolean';
      break;
    case 'repeat':
      valid = only(p, ['repeat']) && ['off', 'all', 'one'].includes(String(p.repeat));
      break;
    case 'speed':
      valid =
        only(p, ['speed', 'preservePitch']) &&
        number(p.speed, 0.5, 1.5) &&
        typeof p.preservePitch === 'boolean';
      break;
    case 'effects':
      valid = only(p, ['audio']) && validAudio(p.audio);
      break;
    case 'queue':
      valid =
        only(p, ['tracks', 'index', 'serverId']) &&
        Array.isArray(p.tracks) &&
        p.tracks.length > 0 &&
        p.tracks.length <= MAX_CONNECT_QUEUE &&
        p.tracks.every(validTrack) &&
        number(p.index, 0, p.tracks.length - 1) &&
        Number.isInteger(p.index) &&
        text(p.serverId, 36) &&
        UUID.test(p.serverId);
      break;
    case 'handoff_prepare':
    case 'handoff_commit':
      valid =
        only(p, ['transferId', 'state']) &&
        text(p.transferId, 36) &&
        UUID.test(p.transferId) &&
        validState(p.state);
      break;
    case 'handoff_cancel':
      valid = only(p, ['transferId']) && text(p.transferId, 36) && UUID.test(p.transferId);
      break;
  }
  if (!valid) throw Error('Unsupported or invalid Connect command payload.');
  return value as unknown as ConnectCommand;
}
export function makeCommand(
  source: string,
  target: string,
  type: CommandType,
  payload: Record<string, unknown>,
  session: string | null,
): ConnectCommand {
  const createdAt = Date.now();
  return validateCommand(
    {
      version: 1,
      id: crypto.randomUUID(),
      sourceDeviceId: source,
      targetDeviceId: target,
      type,
      payload,
      playbackSessionId: session,
      createdAt,
      expiresAt: createdAt + COMMAND_TTL,
    },
    target,
    createdAt,
  );
}
export function interpolatePosition(state: ConnectState, now = Date.now()) {
  return Math.min(
    state.duration,
    Math.max(
      0,
      state.position +
        (state.status === 'playing'
          ? Math.min(15, Math.max(0, now - state.timestamp) / 1000) * state.audio.speed
          : 0),
    ),
  );
}
/** Applied results remain cached so retries return the same ACK without repeating playback. */
export class CommandLedger {
  private entries = new Map<string, Promise<CommandAck>>();
  run(command: ConnectCommand, apply: () => Promise<CommandAck>) {
    const existing = this.entries.get(command.id);
    if (existing) return existing;
    const result = apply();
    this.entries.set(command.id, result);
    while (this.entries.size > 1024) this.entries.delete(this.entries.keys().next().value!);
    return result;
  }
}
