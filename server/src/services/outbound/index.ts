/** OWNER: Agent B (outbound & rules). SMTP send with undo, MIME, outbox worker, Sent copy, uploads, drafts, signatures. */
import { startQueueWorker } from './queue';
import { purgeOldUploads } from './uploads';
import { startTransportJanitor } from './transport';
import { enqueueSend } from './queue';
import { setDivertSender } from '../rules/divert';

export { enqueueSend, cancelSend, listOutbox, retrySend, sendNow, shouldSkipServerAppend } from './queue';
export { saveUpload, getUploadMeta, readUpload, deleteUpload } from './uploads';
export { listDrafts, getDraft, createDraft, updateDraft, deleteDraft } from './drafts';
export { listSignatures, createSignature, updateSignature, deleteSignature, sanitizeSignatureHtml } from './signatures';

let started = false;

export async function startOutbound(): Promise<void> {
  if (started) return;
  started = true;
  setDivertSender(enqueueSend);
  startTransportJanitor();
  startQueueWorker();
  const purge = () => {
    try {
      const n = purgeOldUploads();
      if (n) console.log(`[outbound] removed ${n} expired upload(s)`);
    } catch (err) {
      console.error('[outbound] upload cleanup failed', err);
    }
  };
  purge();
  setInterval(purge, 60 * 60_000).unref();
}
