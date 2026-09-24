/**
 * Named reply commands — "the commands" a reply can be steered with, rather than a blank instruction box.
 *
 * Each one is an instruction the draft pipeline already understands, so every command inherits what that path
 * has: the learned style, AuraAI's memory of similar replies, caching, and the pending-draft record that turns
 * whatever is finally sent into a lesson. Crucially it also inherits the no-model path — `composeDraft` reads the
 * stance out of the instruction (`stanceFromInstruction`) and writes real sentences without any model at all, so
 * these work on a server with nothing installed.
 */
import type { AIDraftResponse, ComposeMode } from '@shared/types';
import { HttpError } from '../../lib/http';
import { generateDraft } from './draft';

export interface ReplyCommand {
  id: string;
  /** Shown on the button. */
  label: string;
  /** One line of help. */
  hint: string;
  /**
   * What the reply should say, in the first person.
   *
   * Deliberately phrased as the message, not as an order to a writer. With no model installed, composeDraft runs
   * this through `instructionSentences`, which turns what the user wants to say into sentences — so a directive
   * like "Politely decline, be kind but clear" would be pasted into the email as those words. Written this way it
   * yields a real sentence on the engine path and still reads as intent to a model on the LLM path.
   */
  instruction: string;
  /** Commands that only make sense as an answer to something. */
  replyOnly: boolean;
  /**
   * This command is the entire reply. The no-model engine otherwise answers every question in the incoming mail
   * on top of the instruction, so "Thank them" on "Can you join Thursday at 2pm?" would send thanks *and* an
   * acceptance the user never gave. Commands that do carry a stance (accept, decline, suggest a time) want that
   * behaviour, because answering the question is the point.
   */
  whole?: boolean;
}

export const REPLY_COMMANDS: ReplyCommand[] = [
  { id: 'accept', label: 'Accept', hint: 'Agree to what they asked', instruction: 'Yes, that works for me.', replyOnly: true },
  { id: 'decline', label: 'Decline', hint: 'Say no, politely', instruction: "Unfortunately I can't do this.", replyOnly: true },
  { id: 'propose_time', label: 'Suggest a time', hint: 'Offer another time', instruction: "That time doesn't work for me, could we find another?", replyOnly: true },
  { id: 'need_more_info', label: 'Ask for detail', hint: 'Ask what you need to know', instruction: 'Could you send me a little more detail before I answer?', replyOnly: true, whole: true },
  { id: 'acknowledge', label: 'Acknowledge', hint: 'Confirm it arrived', instruction: "Thanks, I've received this and will come back to you shortly.", replyOnly: true, whole: true },
  { id: 'thanks', label: 'Thank them', hint: 'Short thank-you', instruction: 'Thank you, that is much appreciated.', replyOnly: true, whole: true },
  { id: 'chase', label: 'Chase up', hint: 'Follow up on no reply', instruction: 'Just following up on my previous email.', replyOnly: false, whole: true },
];

const byId = new Map(REPLY_COMMANDS.map((c) => [c.id, c]));

export interface ReplyCommandRequest {
  /** A command id, or free text — "tell them I am on leave until the 4th". */
  command: string;
  messageId?: string;
  accountId?: string;
  mode?: ComposeMode;
  /** What is already in the composer, for commands that edit rather than write. */
  currentDraft?: string;
}

/**
 * Run a named command, or free text if it isn't one. Free text is passed through untouched — the pipeline already
 * reads a stance and dates out of a plain English instruction.
 */
export function runReplyCommand(userId: string, req: ReplyCommandRequest): Promise<AIDraftResponse> {
  const raw = req.command.trim();
  if (!raw) throw new HttpError(400, 'Say what the reply should do');
  const known = byId.get(raw);
  if (known?.replyOnly && !req.messageId) throw new HttpError(400, `“${known.label}” needs a message to reply to`);
  return generateDraft(userId, {
    mode: req.mode ?? (req.messageId ? 'reply' : 'new'),
    ...(req.messageId ? { messageId: req.messageId } : {}),
    ...(req.accountId ? { accountId: req.accountId } : {}),
    instruction: known ? known.instruction : raw.slice(0, 2000),
    ...(known?.whole ? { instructionOnly: true } : {}),
    ...(req.currentDraft ? { currentDraft: req.currentDraft } : {}),
  });
}
