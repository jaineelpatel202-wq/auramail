/**
 * "Continue with Google / Microsoft" for linking a mailbox.
 *
 * The provider is opened in a popup. When it sends the user back, the server links the mailbox and redirects the
 * popup to `/mail?mailbox=…`; the snippet below (running inside that popup) hands the result to the window that
 * opened it and closes itself. No password is ever typed into AuraMail.
 */
import { post } from './api';

export type MailboxProvider = 'google' | 'microsoft';

export interface MailboxSignInResult {
  status: 'connected' | 'reconnected' | 'error';
  email?: string;
  message?: string;
}

const MESSAGE_TYPE = 'auramail:mailbox-oauth';

/**
 * Called once on start-up. In the OAuth popup it reports the result to the opener and closes; returns true so the
 * app doesn't bother rendering there.
 */
export function handleMailboxPopupCallback(): boolean {
  const params = new URLSearchParams(window.location.search);
  const provider = params.get('mailbox');
  if (!provider || !window.opener) return false;
  const result: MailboxSignInResult = {
    status: (params.get('status') as MailboxSignInResult['status']) ?? 'error',
    email: params.get('email') ?? undefined,
    message: params.get('message') ?? undefined,
  };
  try {
    window.opener.postMessage({ type: MESSAGE_TYPE, result }, window.location.origin);
  } catch {
    /* opener gone — closing is still the right thing */
  }
  window.close();
  return true;
}

/** Open the provider's sign-in popup and resolve once it reports back (or the user closes it). */
export async function signInToMailbox(provider: MailboxProvider, opts: { accountId?: string } = {}): Promise<MailboxSignInResult> {
  const { url } = opts.accountId ? await post<{ url: string }>(`/accounts/${opts.accountId}/reconnect`) : await post<{ url: string }>('/accounts/oauth/start', { provider });
  const w = 520;
  const h = 680;
  const left = window.screenX + Math.max(0, (window.outerWidth - w) / 2);
  const top = window.screenY + Math.max(0, (window.outerHeight - h) / 2);
  const popup = window.open(url, 'auramail-mailbox-signin', `width=${w},height=${h},left=${Math.round(left)},top=${Math.round(top)}`);
  if (!popup) throw new Error('Your browser blocked the sign-in window. Allow pop-ups for AuraMail and try again.');

  return new Promise<MailboxSignInResult>((resolve) => {
    let done = false;
    const finish = (result: MailboxSignInResult) => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMessage);
      clearInterval(timer);
      resolve(result);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== MESSAGE_TYPE) return;
      finish(e.data.result as MailboxSignInResult);
      popup.close();
    };
    window.addEventListener('message', onMessage);
    // The popup can also be closed by hand, or land somewhere we can't read
    const timer = window.setInterval(() => {
      if (popup.closed) finish({ status: 'error', message: 'Sign-in window was closed before it finished.' });
    }, 500);
  });
}
