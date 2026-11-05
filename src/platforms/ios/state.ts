import { create } from 'zustand';
import type { IOSAppInfo, IOSSession } from './contracts';
export const useIOSShell = create<{
  endpoint: string;
  info: IOSAppInfo | null;
  session: IOSSession;
}>(() => ({ endpoint: '', info: null, session: { sequence: 0, status: 'signed-out' } }));
