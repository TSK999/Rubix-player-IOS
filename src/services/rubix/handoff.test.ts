import { it, expect, vi } from 'vitest';
import { confirmedHandoff, type HandoffPort } from './handoff';
import type { ConnectState } from './protocol';
function fixture() {
  const order: string[] = [],
    state = { status: 'playing', position: 35 } as ConnectState;
  const port: HandoffPort = {
    snapshot: () => ({ ...state }),
    pause: vi.fn(async () => {
      order.push('source-paused');
      state.status = 'paused';
    }),
    resume: vi.fn(async () => {
      order.push('source-resumed');
    }),
    send: vi.fn(async (type) => {
      order.push(type);
    }),
  };
  return { port, order };
}
it('prepares, confirms source pause, then commits with original playing intent', async () => {
  const { port, order } = fixture();
  await confirmedHandoff(port);
  expect(order).toEqual(['handoff_prepare', 'source-paused', 'handoff_commit']);
  expect(vi.mocked(port.send).mock.calls[1][1].state).toMatchObject({
    status: 'playing',
    position: 35,
  });
  expect(port.resume).not.toHaveBeenCalled();
});
it('preserves the source if destination preparation fails', async () => {
  const { port } = fixture();
  vi.mocked(port.send).mockRejectedValueOnce(Error('wrong server'));
  await expect(confirmedHandoff(port)).rejects.toThrow('wrong server');
  expect(port.pause).not.toHaveBeenCalled();
});
it('restores the source after a failed commit only after confirmed target cancellation', async () => {
  const { port, order } = fixture();
  vi.mocked(port.send).mockImplementation(async (type) => {
    order.push(type);
    if (type === 'handoff_commit') throw Error('play failed');
  });
  await expect(confirmedHandoff(port)).rejects.toThrow('play failed');
  expect(order).toEqual([
    'handoff_prepare',
    'source-paused',
    'handoff_commit',
    'handoff_cancel',
    'source-resumed',
  ]);
});
it('keeps the source paused when commit and cancellation acknowledgements are lost', async () => {
  const { port } = fixture();
  vi.mocked(port.send).mockImplementation(async (type) => {
    if (type !== 'handoff_prepare') throw Error('ACK lost');
  });
  await expect(confirmedHandoff(port)).rejects.toThrow('outcome is unknown');
  expect(port.resume).not.toHaveBeenCalled();
});
