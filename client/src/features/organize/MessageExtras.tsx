import { useState } from 'react';
import { Download, Languages, MailMinus, MailCheck, Printer, X } from 'lucide-react';
import type { MessageDetail } from '@shared/types';
import { Button, MenuItem, MenuSeparator, Spinner } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useLocalStorage } from '@/lib/hooks';
import { downloadEml, printThread } from './printMail';
import { useOrganizeActions, useTranslation } from './organizeApi';

/** The reader's own language, by name ("English"), for "Translate to…". */
export function readerLanguage(): string {
  try {
    const code = (navigator.language || 'en').split('-')[0];
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? 'English';
  } catch {
    return 'English';
  }
}

/** Extra items for an email's ⋯ menu: Translate, Print, Download. */
export function MessageExtraMenu({ message, close, onTranslate }: { message: MessageDetail; close: () => void; onTranslate: () => void }) {
  return (
    <div className="px-1 pb-1">
      <MenuSeparator />
      <MenuItem
        icon={<Languages />}
        onClick={() => {
          close();
          onTranslate();
        }}
      >
        Translate to {readerLanguage()}
      </MenuItem>
      <MenuItem
        icon={<Printer />}
        onClick={() => {
          close();
          void printThread(message.threadId, message.id);
        }}
      >
        Print
      </MenuItem>
      <MenuItem
        icon={<Download />}
        onClick={() => {
          close();
          downloadEml(message.id);
        }}
      >
        Download (.eml)
      </MenuItem>
    </div>
  );
}

function Banner({ icon, children, actions }: { icon: React.ReactNode; children: React.ReactNode; actions: React.ReactNode }) {
  return (
    <div className="mx-0.5 mb-2.5 flex flex-wrap items-center gap-3 rounded-[14px] border border-separator bg-fill px-3.5 py-2 text-[0.8125rem]">
      <span className="text-fg-2 [&_svg]:size-4">{icon}</span>
      <div className="min-w-0 flex-1 text-fg-2">{children}</div>
      <div className="flex items-center gap-1.5">{actions}</div>
    </div>
  );
}

/**
 * Banners above an email's body: unsubscribe from a mailing list, answer a read-receipt request, and the
 * translation when one was asked for.
 */
export function MessageExtras({ message: m, translateTo, onCloseTranslation }: { message: MessageDetail; translateTo: string | null; onCloseTranslation: () => void }) {
  const actions = useOrganizeActions();
  const [unsubscribed, setUnsubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [receipts, setReceipts] = useLocalStorage<Record<string, 1>>('am.readReceipts.answered', {});
  const translation = useTranslation(m.id, translateTo);
  const list = !m.isOutgoing && !!m.headers?.['list-unsubscribe'];
  const askReceipt = !m.isOutgoing && !!m.wantsReadReceipt && !receipts[m.id];
  const answer = () => {
    const keys = Object.keys(receipts);
    setReceipts(Object.fromEntries([...keys.slice(-300).map((k) => [k, 1 as const]), [m.id, 1 as const]]));
  };

  return (
    <>
      {list && !unsubscribed && (
        <Banner
          icon={<MailMinus />}
          actions={
            <Button
              size="sm"
              variant="secondary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                const r = await actions.unsubscribe(m.id);
                setBusy(false);
                if (r && r.method !== 'none') setUnsubscribed(true);
              }}
            >
              Unsubscribe
            </Button>
          }
        >
          This email is from a mailing list.
        </Banner>
      )}
      {askReceipt && (
        <Banner
          icon={<MailCheck />}
          actions={
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  answer();
                  void actions.sendReadReceipt(m.id);
                }}
              >
                Send receipt
              </Button>
              <Button size="sm" variant="ghost" onClick={answer}>
                Don’t send
              </Button>
            </>
          }
        >
          {m.from.name || m.from.address} asked to be told when you read this.
        </Banner>
      )}
      {translateTo && (
        <div className="mx-0.5 mb-2.5 rounded-[14px] border border-accent/30 bg-accent-soft px-4 py-3">
          <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-accent-text">
            <Languages className="size-4" /> Translated to {translateTo} with your private AI
            <button type="button" className="ml-auto rounded-md p-0.5 hover:bg-fill-hover" aria-label="Close translation" onClick={onCloseTranslation}>
              <X className="size-4" />
            </button>
          </div>
          {translation.isLoading ? (
            <div className="flex items-center gap-2 text-[0.8125rem] text-fg-2">
              <Spinner size={14} /> Translating…
            </div>
          ) : translation.isError ? (
            <p className="text-[0.8125rem] text-danger">{errorMessage(translation.error)}</p>
          ) : (
            <p className="text-[0.875rem] leading-relaxed whitespace-pre-wrap text-fg">{translation.data?.text || 'Nothing to translate.'}</p>
          )}
        </div>
      )}
    </>
  );
}
