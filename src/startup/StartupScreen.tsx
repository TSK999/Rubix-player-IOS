import { retryDesktopStartup, useStartup } from './coordinator';
import { StartupPresentation } from './StartupPresentation';
export function StartupScreen() {
  const state = useStartup();
  return <StartupPresentation {...state} onRetry={() => void retryDesktopStartup()} />;
}
