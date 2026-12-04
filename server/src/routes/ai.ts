import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { requireAdmin, uid } from '../auth/sessions';
import {
  addNote,
  ask,
  auraStats,
  deleteMemory,
  forgetAura,
  gemmaStatus,
  listLessons,
  listNotes,
  checkWriting,
  clearCache,
  deleteConversation,
  extractCalendarEvent,
  generateDraft,
  getAIStatus,
  getConversation,
  getSuggestions,
  listConversations,
  rewrite,
  summarize,
  rememberSuggestionUsed,
  runReplyCommand,
  REPLY_COMMANDS,
  styleCard,
} from '../services/ai';
import { requireMessage } from '../services/ai/context';
import { runCalendarCommand } from '../services/calendar/aiCommand';
import { deleteModel, downloadModel, fitsMachine, MODELS, type ModelId } from '../services/ai/runtime/models';
import { stopRuntime } from '../services/ai/runtime/host';
import { HttpError } from '../lib/http';

/** OWNER: Agent C — AI endpoints (all processing is local to this server). */
export const aiRouter = Router();

const id = z.string().min(1).max(64);
const tone = z.enum(['professional', 'friendly', 'concise', 'formal']);

aiRouter.get(
  '/status',
  route(async (req, res) => {
    res.json(await getAIStatus(uid(req)));
  }),
);

const opt = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? undefined);

const draftSchema = z.object({
  mode: z.enum(['new', 'reply', 'replyAll', 'forward']),
  messageId: opt(id),
  accountId: opt(id),
  instruction: opt(z.string().max(4000)),
  tone: opt(tone),
  length: opt(z.enum(['short', 'medium', 'long'])),
  attachmentIds: opt(z.array(z.string().min(1).max(256)).max(20)),
  uploadIds: opt(z.array(id).max(20)),
  currentDraft: opt(z.string().max(50_000)),
});

aiRouter.post(
  '/draft',
  route(async (req, res) => {
    const body = parse(draftSchema, req.body);
    if (body.mode !== 'new' && !body.messageId) body.mode = 'new';
    res.json(await generateDraft(uid(req), body));
  }),
);

aiRouter.post(
  '/suggestions',
  route(async (req, res) => {
    const { messageId } = parse(z.object({ messageId: id }), req.body);
    res.json(await getSuggestions(uid(req), messageId));
  }),
);

/** The named things a reply can be told to do. Free text works too — this is the discoverable set. */
aiRouter.get(
  '/commands',
  route((_req, res) => {
    res.json(REPLY_COMMANDS);
  }),
);

aiRouter.post(
  '/command',
  route(async (req, res) => {
    const body = parse(
      z.object({
        command: z.string().min(1).max(2000),
        messageId: opt(id),
        accountId: opt(id),
        mode: opt(z.enum(['new', 'reply', 'replyAll', 'forward'])),
        currentDraft: opt(z.string().max(50_000)),
      }),
      req.body,
    );
    res.json(await runReplyCommand(uid(req), body));
  }),
);

/** What AuraAI has learned about how you write — so a wrong greeting is visible instead of permanent. */
aiRouter.get(
  '/style',
  route((req, res) => {
    res.json(styleCard(uid(req)));
  }),
);

/**
 * A suggested reply was put into the composer. Parking it here is what lets the system learn: when the message is
 * sent, whatever it was edited into becomes the lesson.
 */
aiRouter.post(
  '/suggestions/used',
  route((req, res) => {
    const { messageId, text, source } = parse(
      z.object({ messageId: id, text: z.string().max(20_000), source: opt(z.enum(['learned', 'quick', 'ai'])) }),
      req.body,
    );
    rememberSuggestionUsed(uid(req), messageId, text, source);
    res.json({ ok: true });
  }),
);

aiRouter.post(
  '/rewrite',
  route(async (req, res) => {
    const body = parse(
      z.object({
        text: z.string().max(100_000),
        action: z.enum(['improve', 'shorten', 'expand', 'formal', 'friendly', 'fix_grammar', 'continue']),
        html: z.boolean().optional(),
      }),
      req.body,
    );
    res.json(await rewrite(uid(req), body));
  }),
);

aiRouter.post(
  '/writing-check',
  route(async (req, res) => {
    const { text } = parse(z.object({ text: z.string().max(100_000) }), req.body);
    res.json(checkWriting(uid(req), text));
  }),
);

aiRouter.post(
  '/summarize',
  route(async (req, res) => {
    const body = parse(z.object({ messageId: opt(id), threadId: opt(id) }).refine((v) => v.messageId || v.threadId, 'messageId or threadId is required'), req.body);
    res.json(await summarize(uid(req), body));
  }),
);

aiRouter.post(
  '/ask',
  route(async (req, res) => {
    const body = parse(z.object({ question: z.string().min(1).max(2000), conversationId: id.nullish(), accountId: id.nullish(), messageId: id.nullish() }), req.body);
    res.json(await ask(uid(req), body));
  }),
);

/** "Add this appointment to my calendar, remind me twice, one day before" — from the reading pane's AI assist. */
aiRouter.post(
  '/calendar',
  route(async (req, res) => {
    const body = parse(z.object({ text: z.string().min(1).max(600), messageId: id.nullish(), accountId: id.nullish(), entryId: id.nullish() }), req.body);
    res.json(await runCalendarCommand(uid(req), body));
  }),
);

aiRouter.get(
  '/conversations',
  route(async (req, res) => {
    res.json(listConversations(uid(req)));
  }),
);

aiRouter.get(
  '/conversations/:id',
  route(async (req, res) => {
    res.json(getConversation(uid(req), parse(id, req.params.id)));
  }),
);

aiRouter.delete(
  '/conversations/:id',
  route(async (req, res) => {
    deleteConversation(uid(req), parse(id, req.params.id));
    res.json({ ok: true });
  }),
);

aiRouter.post(
  '/extract-event',
  route(async (req, res) => {
    const userId = uid(req);
    const { messageId } = parse(z.object({ messageId: id }), req.body);
    requireMessage(userId, messageId);
    res.json({ event: await extractCalendarEvent(userId, messageId) });
  }),
);

aiRouter.post(
  '/cache/clear',
  route(async (req, res) => {
    res.json({ ok: true, removed: clearCache(uid(req)) });
  }),
);

/* ───────────── AuraAI memory ───────────── */

aiRouter.get(
  '/aura',
  route(async (req, res) => {
    const userId = uid(req);
    res.json({ notes: listNotes(userId), lessons: listLessons(userId), stats: auraStats(userId) });
  }),
);

aiRouter.post(
  '/aura/notes',
  route(async (req, res) => {
    const body = parse(z.object({ text: z.string().min(1).max(500), accountId: id.nullish() }), req.body);
    res.json(addNote(uid(req), body.text, body.accountId ?? null));
  }),
);

aiRouter.delete(
  '/aura/notes/:id',
  route(async (req, res) => {
    deleteMemory(uid(req), parse(id, req.params.id), 'note');
    res.json({ ok: true });
  }),
);

aiRouter.delete(
  '/aura/lessons/:id',
  route(async (req, res) => {
    deleteMemory(uid(req), parse(id, req.params.id), 'lesson');
    res.json({ ok: true });
  }),
);

aiRouter.post(
  '/aura/forget',
  route(async (req, res) => {
    const { what } = parse(z.object({ what: z.enum(['lessons', 'vectors', 'all']) }), req.body);
    forgetAura(uid(req), what);
    res.json({ ok: true });
  }),
);

/* ───────────── Private Gemma models (instance-wide, admin only) ───────────── */

const modelId = z.enum(Object.keys(MODELS) as [ModelId, ...ModelId[]]);

aiRouter.post(
  '/gemma/download',
  requireAdmin,
  route(async (req, res) => {
    const { model } = parse(z.object({ model: modelId }), req.body);
    if (!fitsMachine(model)) throw new HttpError(400, `${MODELS[model].label} needs more memory than this server has`);
    void downloadModel(model).catch((err) => console.warn(`[ai] ${model} download failed:`, (err as Error).message));
    res.json(gemmaStatus());
  }),
);

aiRouter.delete(
  '/gemma/models/:model',
  requireAdmin,
  route(async (req, res) => {
    const model = parse(modelId, req.params.model);
    stopRuntime();
    deleteModel(model);
    res.json(gemmaStatus());
  }),
);
