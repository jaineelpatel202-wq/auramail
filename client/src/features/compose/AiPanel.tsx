import { useEffect, useRef, useState, type RefObject } from 'react';
import { motion } from 'motion/react';
import { ArrowUp, GraduationCap, LoaderCircle, Paperclip, Sparkles, Undo2, X, Zap } from 'lucide-react';
import type { AIDraftRequest, AIDraftResponse, AIRewriteAction, AIRewriteResponse, ComposeMode, ReplySuggestion, UserSettings } from '@shared/types';
import { Badge, Button, IconButton, SegmentedControl } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import type { RichEditorHandle } from './RichEditor';
import { looksLikeHtml, sanitizeHtml, textToHtml, type Emitter } from './composeUtils';

export interface AiAttachmentOption {
  key: string;
  label: string;
  kind: 'message' | 'upload';
  /** attachmentId (message) or uploadId (upload) */
  id: string;
}

type Tone = UserSettings['ai']['tone'];
type Length = NonNullable<AIDraftRequest['length']>;

const REWRITES: { action: AIRewriteAction; label: string }[] = [
  { action: 'improve', label: 'Improve' },
  { action: 'shorten', label: 'Shorten' },
  { action: 'expand', label: 'Expand' },
  { action: 'formal', label: 'More formal' },
  { action: 'friendly', label: 'Friendlier' },
  { action: 'fix_grammar', label: 'Fix grammar' },
  { action: 'continue', label: 'Continue' },
];

function aiHtml(res: { html?: string; text: string }): string {
  if (res.html && looksLikeHtml(res.html)) return sanitizeHtml(res.html);
  return textToHtml(res.html || res.text);
}

/** If `full` starts with `prefix` (ignoring whitespace differences), return the remainder; otherwise null. */
function stripPrefixIgnoringWs(full: string, prefix: string): string | null {
  let i = 0;
  let j = 0;
  while (j < prefix.length) {
    if (/\s/.test(prefix[j])) {
      j++;
      continue;
    }
    while (i < full.length && /\s/.test(full[i])) i++;
    if (i >= full.length || full[i] !== prefix[j]) return null;
    i++;
    j++;
  }
  return full.slice(i);
}

export function SuggestionChips({
  suggestions,
  onPick,
  compact,
}: {
  suggestions: ReplySuggestion[];
  onPick: (s: ReplySuggestion) => void;
  compact?: boolean;
}) {
  return (
    <div className={cn('flex gap-1.5', compact ? 'overflow-x-auto [scrollbar-width:none]' : 'flex-wrap')}>
      {suggestions.map((s) => {
        const learned = s.source === 'learned';
        return (
          <button
            key={s.id}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(s)}
            title={learned ? `Learned from your sent mail${s.similarity ? ` · ${Math.round(s.similarity * 100)}% match` : ''}\n\n${s.text}` : s.text}
            className={cn(
              'inline-flex h-8 max-w-[280px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium transition-[background,transform] active:scale-[0.97]',
              learned ? 'bg-accent-soft text-accent-text ring-1 ring-accent/25 hover:ring-accent/45' : 'bg-fill text-fg hover:bg-fill-hover',
            )}
          >
            {learned ? <GraduationCap className="size-3.5 shrink-0" strokeWidth={2} /> : s.source === 'ai' ? <Sparkles className="size-3.5 shrink-0 text-accent-text" strokeWidth={2} /> : <Zap className="size-3.5 shrink-0 text-fg-3" strokeWidth={2} />}
            <span className="truncate">{s.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface AiPanelProps {
  onClose: () => void;
  editor: RefObject<RichEditorHandle | null>;
  selectionEvents: Emitter<void>;
  mode: ComposeMode;
  messageId?: string | null;
  accountId?: string | null;
  settings: UserSettings | undefined;
  attachmentOptions: AiAttachmentOption[];
  isIncluded: (key: string) => boolean;
  onToggleInclude: (key: string) => void;
  suggestions: ReplySuggestion[];
  suggestionsLoading: boolean;
  onPickSuggestion: (s: ReplySuggestion) => void;
  subjectEmpty: boolean;
  onSubject: (subject: string) => void;
  /** When defined, generate immediately with this instruction (once). */
  autoInstruction?: string;
}

export function AiPanel({
  onClose,
  editor,
  selectionEvents,
  mode,
  messageId,
  accountId,
  settings,
  attachmentOptions,
  isIncluded,
  onToggleInclude,
  suggestions,
  suggestionsLoading,
  onPickSuggestion,
  subjectEmpty,
  onSubject,
  autoInstruction,
}: AiPanelProps) {
  const [instruction, setInstruction] = useState(autoInstruction ?? '');
  const [tone, setTone] = useState<Tone>(settings?.ai.tone ?? 'professional');
  const [length, setLength] = useState<Length>('medium');
  const [busy, setBusy] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ provider: string; cached: boolean; used: string[] } | null>(null);
  const [selection, setSelection] = useState<{ words: number } | null>(null);
  const autoRan = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const read = () => {
      const info = editor.current?.getSelectionInfo();
      if (info && !info.collapsed && info.inBody && info.text.trim()) setSelection({ words: info.text.trim().split(/\s+/).length });
      else setSelection(null);
    };
    read();
    return selectionEvents.on(read);
  }, [editor, selectionEvents]);

  const snapshot = () => {
    const html = editor.current?.getBodyHtml() ?? '';
    setUndo(html);
  };

  const generate = async (instr = instruction) => {
    const ed = editor.current;
    if (!ed || busy) return;
    setBusy('draft');
    try {
      const included = attachmentOptions.filter((o) => isIncluded(o.key));
      const current = ed.getBodyText();
      const req: AIDraftRequest = {
        mode,
        messageId: messageId ?? undefined,
        accountId: accountId ?? undefined,
        instruction: instr.trim() || undefined,
        tone,
        length,
        attachmentIds: included.filter((o) => o.kind === 'message').map((o) => o.id),
        uploadIds: included.filter((o) => o.kind === 'upload').map((o) => o.id),
        currentDraft: current || undefined,
      };
      const res = await post<AIDraftResponse>('/ai/draft', req);
      snapshot();
      ed.setBodyHtml(aiHtml(res));
      if (res.subject && subjectEmpty) onSubject(res.subject);
      setMeta({ provider: res.provider, cached: res.cached, used: res.usedAttachments ?? [] });
    } catch (err) {
      toast.error('AI draft failed', { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (autoInstruction === undefined || autoRan.current) return;
    autoRan.current = true;
    void generate(autoInstruction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoInstruction]);

  const rewrite = async (action: AIRewriteAction) => {
    const ed = editor.current;
    if (!ed || busy) return;
    const info = ed.getSelectionInfo();
    const useSelection = !info.collapsed && info.inBody && !!info.text.trim() && action !== 'continue';
    const source = useSelection ? info.text : ed.getBodyText();
    if (!source.trim()) {
      toast.message('Write something first', { description: 'Rewrite works on your selection or the whole draft.' });
      return;
    }
    setBusy(action);
    try {
      const res = await post<AIRewriteResponse>('/ai/rewrite', { text: source, action, html: false });
      snapshot();
      if (useSelection) {
        if (!ed.replaceSelectionWithText(res.text.trim())) ed.setBodyHtml(textToHtml(res.text));
      } else if (action === 'continue') {
        // The server may return only the continuation or the whole text — keep just the new part.
        const addition = stripPrefixIgnoringWs(res.text, source) ?? res.text;
        if (addition.trim()) ed.appendToBody(textToHtml(addition.replace(/^\s+/, '')));
      } else {
        ed.setBodyHtml(textToHtml(res.text));
      }
      setMeta((m) => (m ? { ...m, cached: res.cached } : { provider: 'AI', cached: res.cached, used: [] }));
    } catch (err) {
      toast.error('Rewrite failed', { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const doUndo = () => {
    if (undo === null) return;
    editor.current?.setBodyHtml(undo || '<div><br></div>');
    setUndo(null);
  };

  const isReply = mode === 'reply' || mode === 'replyAll';

  return (
    <motion.section
      aria-label="AI assistant"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 40 }}
      className="shrink-0 overflow-hidden"
    >
      <div className="mx-4 mb-2 mt-1 flex max-h-[min(46vh,420px)] flex-col gap-3 overflow-y-auto rounded-[16px] bg-fill p-3 ring-1 ring-accent/15">
        <div className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-lg bg-accent text-on-accent">
            <Sparkles className="size-3.5" strokeWidth={2.2} />
          </span>
          <span className="text-sm font-semibold text-fg">Write with AI</span>
          {meta && (
            <span className="flex items-center gap-1">
              <Badge tone="neutral">{meta.provider}</Badge>
              {meta.cached && <Badge tone="accent">Cached</Badge>}
              {meta.used.length > 0 && (
                <Badge tone="emerald" icon={<Paperclip />}>
                  {meta.used.length} file{meta.used.length === 1 ? '' : 's'} read
                </Badge>
              )}
            </span>
          )}
          <span className="flex-1" />
          {undo !== null && (
            <Button size="xs" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={doUndo}>
              Undo
            </Button>
          )}
          <IconButton label="Close AI panel" size="sm" onClick={onClose}>
            <X />
          </IconButton>
        </div>

        <div className="relative">
          <textarea
            ref={inputRef}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                void generate();
              }
            }}
            rows={2}
            placeholder={isReply ? 'Tell AI what to say — e.g. "Accept, suggest Thursday 3pm, ask for the agenda"' : 'Tell AI what to say…'}
            className="block w-full resize-none rounded-[12px] border border-input-border bg-input py-2.5 pl-3 pr-12 text-sm leading-relaxed text-fg transition-[border,box-shadow] focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent-soft"
          />
          <button
            type="button"
            onClick={() => void generate()}
            disabled={!!busy}
            aria-label="Generate draft"
            title="Generate draft (Enter)"
            className="absolute bottom-2 right-2 inline-flex size-8 items-center justify-center rounded-[10px] bg-accent text-on-accent shadow-sm transition-[background,transform] hover:bg-accent-hover active:scale-95 disabled:opacity-60"
          >
            {busy === 'draft' ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" strokeWidth={2.4} />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-fg-2">Tone</span>
            <SegmentedControl
              size="sm"
              value={tone}
              onChange={setTone}
              options={[
                { value: 'professional', label: 'Professional' },
                { value: 'friendly', label: 'Friendly' },
                { value: 'concise', label: 'Concise' },
                { value: 'formal', label: 'Formal' },
              ]}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-fg-2">Length</span>
            <SegmentedControl
              size="sm"
              value={length}
              onChange={setLength}
              options={[
                { value: 'short', label: 'Short' },
                { value: 'medium', label: 'Medium' },
                { value: 'long', label: 'Long' },
              ]}
            />
          </div>
        </div>

        {attachmentOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-fg-2">Read attachments</span>
            {attachmentOptions.map((o) => {
              const on = isIncluded(o.key);
              return (
                <button
                  key={o.key}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => onToggleInclude(o.key)}
                  className={cn(
                    'inline-flex h-7 max-w-[220px] items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors',
                    on ? 'bg-accent-soft text-accent-text' : 'bg-glass-soft text-fg-2 hover:text-fg',
                  )}
                >
                  <span className={cn('flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border', on ? 'border-accent bg-accent text-on-accent' : 'border-input-border')}>
                    {on && (
                      <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <path d="m2.5 6.2 2.3 2.3 4.7-5" />
                      </svg>
                    )}
                  </span>
                  <span className="truncate">{o.label}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-fg-2">
            Rewrite {selection ? `selection (${selection.words} word${selection.words === 1 ? '' : 's'})` : 'whole draft'}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {REWRITES.map((r) => (
              <Button
                key={r.action}
                size="xs"
                variant="glass"
                disabled={!!busy}
                loading={busy === r.action}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void rewrite(r.action)}
              >
                {r.label}
              </Button>
            ))}
          </div>
        </div>

        {isReply && settings?.ai.smartSuggestions !== false && (suggestionsLoading || suggestions.length > 0) && (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-fg-2">
              Suggested replies
              {suggestions.some((s) => s.source === 'learned') && (
                <span className="inline-flex items-center gap-1 text-accent-text">
                  <GraduationCap className="size-3.5" /> learned from your sent mail
                </span>
              )}
            </span>
            {suggestionsLoading ? (
              <div className="flex gap-1.5">
                {[88, 120, 96].map((w) => (
                  <span key={w} className="h-8 animate-pulse rounded-full bg-fill-active" style={{ width: w }} />
                ))}
              </div>
            ) : (
              <SuggestionChips suggestions={suggestions} onPick={onPickSuggestion} />
            )}
          </div>
        )}
      </div>
    </motion.section>
  );
}
