import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { handleMailboxPopupCallback } from './lib/mailboxSignIn';
import './styles/index.css';

// The mailbox OAuth popup only reports its result to the window that opened it — never render the app there.
if (!handleMailboxPopupCallback())
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
