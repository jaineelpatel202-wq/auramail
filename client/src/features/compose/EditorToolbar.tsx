import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ALargeSmall,
  Baseline,
  Bold,
  ChevronDown,
  CodeXml,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  RemoveFormatting,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  TextQuote,
  Underline,
  Unlink,
} from 'lucide-react';
import type { Signature } from '@shared/types';
import { Button, IconButton, Input, MenuItem } from '@/components/ui';
import { cn } from '@/lib/utils';
import { Floating } from './Floating';
import type { RichEditorHandle } from './RichEditor';
import { SignaturePicker } from './SignaturePicker';
import { INLINE_IMAGE_MAX_BYTES, normalizeUrl, readFileAsDataUrl, type Emitter } from './composeUtils';

type Panel = 'size' | 'color' | 'align' | 'link' | null;

const FORMAT_COMMANDS = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'] as const;
type FormatState = Partial<Record<(typeof FORMAT_COMMANDS)[number], boolean>>;

/** Text colors for the *email content* (what recipients see), not UI tokens. */
const TEXT_COLORS = [
  { name: 'Black', value: '#111318' },
  { name: 'Graphite', value: '#4b5260' },
  { name: 'Red', value: '#d0182f' },
  { name: 'Orange', value: '#d9480f' },
  { name: 'Amber', value: '#b7791f' },
  { name: 'Green', value: '#16813a' },
  { name: 'Teal', value: '#0f766e' },
  { name: 'Blue', value: '#0a6bd6' },
  { name: 'Indigo', value: '#4338ca' },
  { name: 'Purple', value: '#7c3aed' },
  { name: 'Pink', value: '#db2777' },
  { name: 'Gray', value: '#8a909c' },
];

const FONT_SIZES = [
  { label: 'Small', value: '2', className: 'text-[0.8125rem]' },
  { label: 'Normal', value: '3', className: 'text-[0.9375rem]' },
  { label: 'Large', value: '5', className: 'text-[1.125rem]' },
  { label: 'Huge', value: '6', className: 'text-[1.375rem] font-semibold' },
];

function Sep() {
  return <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-separator" />;
}

export interface EditorToolbarProps {
  editor: RefObject<RichEditorHandle | null>;
  selectionEvents: Emitter<void>;
  linkRequests: Emitter<void>;
  onInsertHtml: () => void;
  onAttachFiles: (files: File[]) => void;
  onNotice: (message: string) => void;
  signatures: Signature[];
  signaturesLoading: boolean;
  accountId: string | null;
  onPickSignature: (sig: Signature | null) => void;
  onManageSignatures: () => void;
  trailing?: ReactNode;
}

export function EditorToolbar({
  editor,
  selectionEvents,
  linkRequests,
  onInsertHtml,
  onAttachFiles,
  onNotice,
  signatures,
  signaturesLoading,
  accountId,
  onPickSignature,
  onManageSignatures,
  trailing,
}: EditorToolbarProps) {
  const [panel, setPanel] = useState<Panel>(null);
  const [formats, setFormats] = useState<FormatState>({});
  const sizeRef = useRef<HTMLButtonElement>(null);
  const colorRef = useRef<HTMLButtonElement>(null);
  const alignRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLButtonElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);

  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [linkMode, setLinkMode] = useState<{ existing: boolean; needsText: boolean }>({ existing: false, needsText: false });
  const [linkError, setLinkError] = useState<string | null>(null);

  useEffect(() => {
    let raf = 0;
    const off = selectionEvents.on(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const ed = editor.current;
        if (!ed) return;
        const next: FormatState = {};
        for (const c of FORMAT_COMMANDS) next[c] = ed.queryState(c);
        setFormats((prev) => (FORMAT_COMMANDS.every((c) => prev[c] === next[c]) ? prev : next));
      });
    });
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, [selectionEvents, editor]);

  const openLink = () => {
    const ed = editor.current;
    if (!ed) return;
    const existing = ed.getLinkAtSelection();
    const sel = ed.getSelectionInfo();
    setLinkUrl(existing?.href ?? (normalizeUrl(sel.text) ? sel.text.trim() : ''));
    setLinkText(existing?.text ?? '');
    setLinkMode({ existing: !!existing, needsText: !existing && sel.collapsed });
    setLinkError(null);
    setPanel('link');
  };

  const openLinkRef = useRef(openLink);
  openLinkRef.current = openLink;
  useEffect(() => linkRequests.on(() => openLinkRef.current()), [linkRequests]);

  const applyLink = () => {
    const url = normalizeUrl(linkUrl);
    if (!url) {
      setLinkError('Enter a valid web address or email');
      return;
    }
    setPanel(null);
    editor.current?.setLink(url, linkMode.needsText || linkMode.existing ? linkText.trim() || undefined : undefined);
  };

  const cmd = (command: string, value?: string) => editor.current?.exec(command, value);

  const tool = (label: string, icon: ReactNode, onClick: () => void, active?: boolean, ref?: RefObject<HTMLButtonElement | null>) => (
    <IconButton
      ref={ref}
      label={label}
      size="sm"
      active={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="shrink-0 [&_svg]:size-[17px]"
    >
      {icon}
    </IconButton>
  );

  const onImagePicked = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > INLINE_IMAGE_MAX_BYTES) {
      onAttachFiles([file]);
      onNotice(`${file.name} is larger than 1 MB, so it was added as an attachment.`);
      return;
    }
    try {
      editor.current?.insertImage(await readFileAsDataUrl(file), file.name);
    } catch {
      onAttachFiles([file]);
    }
  };

  return (
    <div className="flex items-center gap-1 px-4 py-1.5" role="toolbar" aria-label="Formatting">
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tool('Bold (⌘B)', <Bold strokeWidth={2.2} />, () => cmd('bold'), formats.bold)}
        {tool('Italic (⌘I)', <Italic strokeWidth={2} />, () => cmd('italic'), formats.italic)}
        {tool('Underline (⌘U)', <Underline strokeWidth={2} />, () => cmd('underline'), formats.underline)}
        {tool('Strikethrough (⌘⇧X)', <Strikethrough strokeWidth={2} />, () => cmd('strikeThrough'), formats.strikeThrough)}
        <Sep />
        <button
          ref={sizeRef}
          type="button"
          title="Text size"
          aria-label="Text size"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setPanel(panel === 'size' ? null : 'size')}
          className={cn(
            'inline-flex h-7 shrink-0 items-center gap-0.5 rounded-[10px] px-1.5 text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg',
            panel === 'size' && 'bg-accent-soft text-accent-text',
          )}
        >
          <ALargeSmall className="size-[18px]" strokeWidth={1.9} />
          <ChevronDown className="size-3" strokeWidth={2.2} />
        </button>
        {tool('Text color', <Baseline strokeWidth={1.9} />, () => setPanel(panel === 'color' ? null : 'color'), panel === 'color', colorRef)}
        <Sep />
        {tool('Bulleted list', <List strokeWidth={1.9} />, () => cmd('insertUnorderedList'), formats.insertUnorderedList)}
        {tool('Numbered list', <ListOrdered strokeWidth={1.9} />, () => cmd('insertOrderedList'), formats.insertOrderedList)}
        {tool('Align', <TextAlignStart strokeWidth={1.9} />, () => setPanel(panel === 'align' ? null : 'align'), panel === 'align', alignRef)}
        {tool('Quote', <TextQuote strokeWidth={1.9} />, () => editor.current?.toggleQuote())}
        <Sep />
        {tool('Link (⌘K)', <Link2 strokeWidth={1.9} />, () => (panel === 'link' ? setPanel(null) : openLink()), panel === 'link', linkRef)}
        {tool('Insert image', <ImagePlus strokeWidth={1.9} />, () => {
          editor.current?.saveSelection();
          imageInput.current?.click();
        })}
        {tool('Insert HTML', <CodeXml strokeWidth={1.9} />, () => {
          editor.current?.saveSelection();
          onInsertHtml();
        })}
        {tool('Clear formatting', <RemoveFormatting strokeWidth={1.9} />, () => {
          cmd('removeFormat');
          cmd('unlink');
        })}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {trailing}
        <SignaturePicker
          signatures={signatures}
          loading={signaturesLoading}
          accountId={accountId}
          getCurrentId={() => editor.current?.getSignatureId() ?? null}
          onPick={onPickSignature}
          onManage={onManageSignatures}
        />
      </div>

      <input
        ref={imageInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void onImagePicked(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <Floating open={panel === 'size'} onClose={() => setPanel(null)} anchorRef={sizeRef} width={180}>
        {FONT_SIZES.map((s) => (
          <MenuItem
            key={s.value}
            onClick={() => {
              setPanel(null);
              cmd('fontSize', s.value);
            }}
          >
            <span className={s.className}>{s.label}</span>
          </MenuItem>
        ))}
      </Floating>

      <Floating open={panel === 'color'} onClose={() => setPanel(null)} anchorRef={colorRef} width={216}>
        <div className="grid grid-cols-6 gap-1.5 p-1.5">
          {TEXT_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={c.name}
              aria-label={c.name}
              onClick={() => {
                setPanel(null);
                cmd('foreColor', c.value);
              }}
              className="size-7 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)] transition-transform hover:scale-110 focus-visible:scale-110"
              style={{ background: c.value }}
            />
          ))}
        </div>
      </Floating>

      <Floating open={panel === 'align'} onClose={() => setPanel(null)} anchorRef={alignRef} width={168}>
        {(
          [
            ['Align left', 'justifyLeft', <TextAlignStart key="l" />],
            ['Center', 'justifyCenter', <TextAlignCenter key="c" />],
            ['Align right', 'justifyRight', <TextAlignEnd key="r" />],
          ] as const
        ).map(([label, command, icon]) => (
          <MenuItem
            key={command}
            icon={icon}
            onClick={() => {
              setPanel(null);
              cmd(command);
            }}
          >
            {label}
          </MenuItem>
        ))}
      </Floating>

      <Floating open={panel === 'link'} onClose={() => setPanel(null)} anchorRef={linkRef} width={320} className="p-3">
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-fg-2">Web address or email</span>
            <Input
              autoFocus
              value={linkUrl}
              invalid={!!linkError}
              onChange={(e) => {
                setLinkUrl(e.target.value);
                setLinkError(null);
              }}
              placeholder="https://"
            />
          </label>
          {(linkMode.needsText || linkMode.existing) && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-fg-2">Text to display</span>
              <Input value={linkText} onChange={(e) => setLinkText(e.target.value)} placeholder="Optional" />
            </label>
          )}
          {linkError && <p className="text-xs font-medium text-danger">{linkError}</p>}
          <div className="flex items-center justify-end gap-2 pt-0.5">
            {linkMode.existing && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Unlink className="size-4" />}
                className="mr-auto text-danger"
                onClick={() => {
                  setPanel(null);
                  editor.current?.removeLink();
                }}
              >
                Remove
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setPanel(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit">
              {linkMode.existing ? 'Update' : 'Add link'}
            </Button>
          </div>
        </form>
      </Floating>
    </div>
  );
}
