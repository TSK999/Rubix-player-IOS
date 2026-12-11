import { ConnectedRuntime } from './components/connected/ConnectedRuntime';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './styles/index.css';
import { queryClient } from './services/navidrome/api';
const App = (
  await (import.meta.env.VITE_PLATFORM === 'ios'
    ? import('./platforms/ios/IOSApp')
    : import.meta.env.VITE_PLATFORM === 'web'
      ? import('./mobile/MobileApp')
      : import('./App'))
).default;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <ConnectedRuntime />
    </QueryClientProvider>
  </StrictMode>,
);
