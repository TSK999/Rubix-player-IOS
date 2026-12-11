import type { ConnectState, CommandType } from './protocol';
export interface HandoffPort {
  snapshot: () => ConnectState;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  send: (type: CommandType, payload: Record<string, unknown>) => Promise<unknown>;
}
/** Prepare destination without playing, confirm source pause, then commit. */
export async function confirmedHandoff(port: HandoffPort) {
  const transferId = crypto.randomUUID(),
    initial = port.snapshot();
  await port.send('handoff_prepare', { transferId, state: initial });
  let paused = false;
  try {
    await port.pause();
    paused = true;
    const state = port.snapshot();
    state.status = initial.status;
    await port.send('handoff_commit', { transferId, state });
  } catch (error) {
    // A commit ACK may have been lost. Only restore the source after the destination
    // confirms cancellation/pause; otherwise keep it paused to prevent duplicate audio.
    let cancelled = false;
    try {
      await port.send('handoff_cancel', { transferId });
      cancelled = true;
    } catch {
      /* Delivery unknown. */
    }
    if (paused && cancelled && initial.status === 'playing') await port.resume();
    if (paused && !cancelled)
      throw Error(
        'Transfer outcome is unknown. The source remains paused. Check the target before resuming.',
      );
    throw error;
  }
}
