import { useEffect } from 'react';
import { startAccountSession } from '../../services/rubix/auth';
import { startRubixConnect } from '../../services/rubix/connect';
import { startListeningRecorder } from '../../services/rubix/listening';
import { startPreferenceSync } from '../../services/rubix/preferences';
import { useConnectedUI, ConnectedDialog } from './ConnectedControls';
import { AccountPanel } from './AccountPanel';
import { ConnectPanel } from './ConnectPanel';
import './connected.css';
export function ConnectedRuntime() {
  const panel = useConnectedUI((s) => s.panel);
  useEffect(() => {
    const stops = [
      startAccountSession(),
      startRubixConnect(),
      startListeningRecorder(),
      startPreferenceSync(),
    ];
    return () => stops.reverse().forEach((stop) => stop());
  }, []);
  return panel ? (
    <ConnectedDialog title={panel === 'account' ? 'Rubix account' : 'Rubix Connect'}>
      {panel === 'account' ? <AccountPanel /> : <ConnectPanel />}
    </ConnectedDialog>
  ) : null;
}
