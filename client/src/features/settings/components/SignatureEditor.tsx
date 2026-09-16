import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bold, Code, Eye, ImagePlus, Italic, Link2, Link2Off, Palette, RemoveFormatting, Trash2, Type, Underline } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, Signature, SignatureInput } from '@shared/types';
import { Button, Checkbox, Field, IconButton, Input, Modal, SegmentedControl, Select, Textarea, useConfirm } from '@/components/ui';
import { del, errorMessage, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { HtmlPaperPreview, sanitizeForEditor } from './HtmlPreview';

type Mode = 'visual' | 'html';

const TEXT_COLORS = ['#111318', '#4b5160', '#0a6cff', '#5e5ce6', '#16813a', '#d0182f', '#c2410c', '#9a5b00'];

const STARTER = `<table cellpadding="0" cellspacing="0" style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#111318">
  <tr>
    <td style="padding-right:14px;border-right:2px solid #0a6cff">
      <strong style="font-size:15px">Your Name</strong><br>
      <span style="color:#4b5160">Role · Company</span>
    </td>
    <td style="padding-left:14px;color:#4b5160">
      <a href="mailto:you@example.com" style="color:#0a6cff;text-decoration:none">you@example.com</a><br>
      +1 555 010 0000
    </td>
  </tr>
</table>`;

export interface SignatureDraftSeed {
  signature?: Signature;
  accountId?: string | null;
}

export function SignatureEditor({ open, seed, accounts, onClose }: { open: boolean; seed: SignatureDraftSeed | null; accounts: Account[]; onClose: () => void }) {
  const existing = seed?.signature;
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [html, setHtml] = useState('');
  const [isDefaultNew, setDefaultNew] = useState(false);
  const [isDefaultReply, setDefaultReply] = useState(false);
  const [mode, setMode] = useState<Mode>('visual');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = useRef('');
  const confirming = useRef(false);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ids = { name: useId(), account: useId() };

  useEffect(() => {
    if (!open || !seed) return;
    const s = seed.signature;
    setName(s?.name ?? '');
    setAccountId(s ? s.accountId : (seed.accountId ?? null));
    setHtml(s?.html ?? '');
    setDefaultNew(s?.isDefaultNew ?? false);
    setDefaultReply(s?.isDefaultReply ?? false);
    setMode(s && /<(style|table)\b/i.test(s.html) ? 'html' : 'visual');
    setError(null);
    initial.current = JSON.stringify([s?.name ?? '', s ? s.accountId : (seed.accountId ?? null), s?.html ?? '', s?.isDefaultNew ?? false, s?.isDefaultReply ?? false]);
  }, [open, seed]);

  const dirty = open && JSON.stringify([name, accountId, html, isDefaultNew, isDefaultReply]) !== initial.current;

  const requestClose = async () => {
    if (confirming.current || saving) return;
    if (dirty) {
      confirming.current = true;
      const ok = await confirm({ title: 'Discard changes?', description: 'Your edits to this signature haven’t been saved.', confirmLabel: 'Discard', danger: true });
      confirming.current = false;
      if (!ok) return;
    }
    onClose();
  };

  const save = async () => {
    if (!name.trim()) return setError('Give this signature a name');
    if (!html.trim()) return setError('The signature is empty');
    setSaving(true);
    setError(null);
    const body: SignatureInput = { name: name.trim(), accountId, html, isDefaultNew, isDefaultReply };
    try {
      if (existing) await patch<Signature>(`/signatures/${existing.id}`, body);
      else await post<Signature>('/signatures', body);
      await qc.invalidateQueries({ queryKey: qk.signatures });
      toast.success(existing ? 'Signature saved' : 'Signature created');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    confirming.current = true;
    const ok = await confirm({ title: `Delete “${existing.name}”?`, confirmLabel: 'Delete signature', danger: true });
    confirming.current = false;
    if (!ok) return;
    try {
      await del(`/signatures/${existing.id}`);
      await qc.invalidateQueries({ queryKey: qk.signatures });
      toast.success('Signature deleted');
      onClose();
    } catch (err) {
      toast.error('Couldn’t delete the signature', { description: errorMessage(err) });
    }
  };

  const scopeLabel = accountId ? (accounts.find((a) => a.id === accountId)?.email ?? 'this account') : 'all accounts';

  return (
    <Modal
      open={open}
      onClose={requestClose}
      size="xl"
      title={existing ? 'Edit signature' : 'New signature'}
      description="Write it visually or paste HTML — the preview shows exactly what recipients will see."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div>
            {existing && (
              <Button variant="ghost" className="text-danger!" icon={<Trash2 className="size-4" />} onClick={remove}>
                Delete
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3">
            {error && <span className="text-[0.8125rem] font-medium text-danger">{error}</span>}
            <Button variant="ghost" onClick={requestClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={save}>
              {existing ? 'Save signature' : 'Create signature'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <div className="grid gap-4 sm:grid-cols-[1fr_280px]">
          <Field label="Name" htmlFor={ids.name}>
            <Input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Work — full" autoFocus={!existing} />
          </Field>
          <Field label="Use with" htmlFor={ids.account}>
            <Select id={ids.account} value={accountId ?? ''} onChange={(e) => setAccountId(e.target.value || null)}>
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName ? `${a.displayName} — ${a.email}` : a.email}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Checkbox checked={isDefaultNew} onChange={setDefaultNew} label={<span>Default for new messages <span className="text-fg-3">({scopeLabel})</span></span>} />
          <Checkbox checked={isDefaultReply} onChange={setDefaultReply} label={<span>Default for replies & forwards <span className="text-fg-3">({scopeLabel})</span></span>} />
        </div>

        <div className="grid min-h-0 gap-5 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <SegmentedControl
                size="sm"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'visual', label: 'Visual', icon: <Type /> },
                  { value: 'html', label: 'HTML code', icon: <Code /> },
                ]}
              />
              {!html.trim() && (
                <Button size="xs" variant="ghost" onClick={() => setHtml(STARTER)}>
                  Start from a template
                </Button>
              )}
            </div>
            {mode === 'visual' ? <VisualEditor html={html} onChange={setHtml} /> : <HtmlCodeEditor html={html} onChange={setHtml} />}
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            <div className="flex h-7 items-center gap-1.5 text-[0.8125rem] font-medium text-fg-2">
              <Eye className="size-4" /> Preview
            </div>
            <div className="overflow-hidden rounded-[14px] border border-separator bg-paper shadow-[0_12px_30px_-18px_rgba(15,23,42,0.35)]">
              <div className="border-b border-[#e6e8ee] px-5 py-2.5 text-xs text-[#4b5160]">
                <span className="text-[#111318]">Hi Sam,</span> thanks for the update — talk soon.
              </div>
              {html.trim() ? (
                <HtmlPaperPreview html={html} minHeight={140} maxHeight={420} title="Signature preview" />
              ) : (
                <div className="flex h-[140px] items-center justify-center px-6 text-center text-[0.8125rem] text-[#4b5160]">Your signature will appear here.</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ───────── Visual editor (contentEditable) ───────── */

function VisualEditor({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const lastEmitted = useRef<string | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [linkOpen, setLinkOpen] = useState<null | 'link' | 'image'>(null);
  const [url, setUrl] = useState('');
  const [colorsOpen, setColorsOpen] = useState(false);
  const hasStyleBlock = /<style\b/i.test(html);

  useEffect(() => {
    const el = ref.current;
    if (!el || html === lastEmitted.current) return;
    el.innerHTML = sanitizeForEditor(html);
  }, [html]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const value = el.innerHTML === '<br>' ? '' : el.innerHTML;
    lastEmitted.current = value;
    onChange(value);
  };

  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ref.current?.contains(sel.anchorNode)) savedRange.current = sel.getRangeAt(0).cloneRange();
  };

  const restoreSelection = () => {
    const sel = window.getSelection();
    ref.current?.focus();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
  };

  const exec = (command: string, value?: string) => {
    restoreSelection();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(command, false, value);
    saveSelection();
    emit();
  };

  const applyUrl = () => {
    const v = url.trim();
    if (!v) return setLinkOpen(null);
    const href = linkOpen === 'link' && !/^(https?:|mailto:|tel:)/i.test(v) ? (v.includes('@') ? `mailto:${v}` : `https://${v}`) : v;
    if (linkOpen === 'link') exec('createLink', href);
    else exec('insertImage', href);
    setLinkOpen(null);
    setUrl('');
  };

  const tool = (label: string, icon: React.ReactNode, onClick: () => void, active?: boolean) => (
    <IconButton label={label} size="sm" active={active} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {icon}
    </IconButton>
  );

  return (
    <div className="flex flex-col overflow-hidden rounded-[14px] border border-input-border bg-input">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-separator px-1.5 py-1">
        {tool('Bold', <Bold />, () => exec('bold'))}
        {tool('Italic', <Italic />, () => exec('italic'))}
        {tool('Underline', <Underline />, () => exec('underline'))}
        <span className="mx-1 h-5 w-px bg-separator" />
        {tool(
          'Insert link',
          <Link2 />,
          () => {
            saveSelection();
            setColorsOpen(false);
            setLinkOpen(linkOpen === 'link' ? null : 'link');
          },
          linkOpen === 'link',
        )}
        {tool('Remove link', <Link2Off />, () => exec('unlink'))}
        {tool(
          'Insert image from URL',
          <ImagePlus />,
          () => {
            saveSelection();
            setColorsOpen(false);
            setLinkOpen(linkOpen === 'image' ? null : 'image');
          },
          linkOpen === 'image',
        )}
        <span className="mx-1 h-5 w-px bg-separator" />
        {tool(
          'Text color',
          <Palette />,
          () => {
            saveSelection();
            setLinkOpen(null);
            setColorsOpen((v) => !v);
          },
          colorsOpen,
        )}
        {tool('Clear formatting', <RemoveFormatting />, () => exec('removeFormat'))}
      </div>

      {linkOpen && (
        <div className="flex items-center gap-2 border-b border-separator px-2.5 py-2">
          <Input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyUrl();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setLinkOpen(null);
              }
            }}
            placeholder={linkOpen === 'link' ? 'https://example.com or name@example.com' : 'https://example.com/logo.png'}
            className="h-8"
            aria-label={linkOpen === 'link' ? 'Link address' : 'Image address'}
          />
          <Button size="sm" variant="primary" onMouseDown={(e) => e.preventDefault()} onClick={applyUrl}>
            {linkOpen === 'link' ? 'Link' : 'Insert'}
          </Button>
        </div>
      )}
      {colorsOpen && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-separator px-2.5 py-2">
          {TEXT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Text color ${c}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                exec('foreColor', c);
                setColorsOpen(false);
              }}
              className="size-6 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)] transition-transform hover:scale-110"
              style={{ background: c }}
            />
          ))}
          <label className="relative ml-1 flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium text-fg-2 hover:bg-fill-hover">
            Custom…
            <input type="color" className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => exec('foreColor', e.target.value)} aria-label="Custom text color" />
          </label>
        </div>
      )}

      {hasStyleBlock && (
        <p className="border-b border-separator bg-fill px-3 py-2 text-xs text-fg-2">
          This signature has an embedded <code className="font-mono">&lt;style&gt;</code> block. Editing here will drop it — use <span className="font-medium text-fg">HTML code</span> to keep it.
        </p>
      )}

      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label="Signature content"
        contentEditable
        suppressContentEditableWarning
        onInput={emit}
        onBlur={saveSelection}
        onKeyUp={saveSelection}
        onMouseUp={saveSelection}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text/html');
          if (!pasted) return;
          e.preventDefault();
          document.execCommand('insertHTML', false, sanitizeForEditor(pasted));
          emit();
        }}
        data-placeholder="Type your signature…"
        className={cn(
          'scroll-area min-h-[220px] max-h-[380px] bg-paper px-4 py-3.5 text-[14px] leading-normal text-paper-fg outline-none',
          '[&_a]:text-[#0a6cff] [&_a]:underline [&_img]:inline-block [&_img]:max-w-full',
          'empty:before:pointer-events-none empty:before:text-[#535a68] empty:before:content-[attr(data-placeholder)]',
        )}
      />
    </div>
  );
}

/* ───────── HTML code editor ───────── */

function HtmlCodeEditor({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        value={html}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Tab' && !e.shiftKey) {
            e.preventDefault();
            const t = e.currentTarget;
            const { selectionStart: s, selectionEnd: end } = t;
            const next = `${t.value.slice(0, s)}  ${t.value.slice(end)}`;
            onChange(next);
            requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2));
          }
        }}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        aria-label="Signature HTML code"
        placeholder={'<table>…</table>\n\nPaste the HTML code of your signature here.'}
        className="min-h-[300px] resize-y rounded-[14px] font-mono text-[0.8125rem] leading-relaxed whitespace-pre"
      />
      <p className="text-xs text-fg-3">Inline styles, tables and hosted images are supported. Scripts and forms are removed for safety.</p>
    </div>
  );
}
