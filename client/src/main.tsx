// Order matters: tokens.css declares the cascade layers (legacy < mantine) before Mantine's CSS loads.
import './theme/tokens.css';
import '@mantine/core/styles.layer.css';
import '@mantine/notifications/styles.layer.css';
import './styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { App } from './App.tsx';
import { cssVariablesResolver, theme } from './theme/theme.ts';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} forceColorScheme="dark" cssVariablesResolver={cssVariablesResolver}>
      <Notifications position="top-center" limit={3} zIndex={500} />
      <App />
    </MantineProvider>
  </StrictMode>,
);
