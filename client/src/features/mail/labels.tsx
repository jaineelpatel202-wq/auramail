import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Minus, Plus, Search, Tag } from 'lucide-react';
import { toast } from 'sonner';
import type { AccentColor, Label, LabelInput, LabelPatch } from '@shared/types';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { Button, Field, Input, Modal } from '@/components/ui';
import { cn } from '@/lib/utils';

/** Mid-tone swatch per colour; chips derive readable light/dark text from it with color-mix. */
export const LABEL_COLORS: Record<AccentColor, string> = {
  blue: '#2563eb',
  indigo: '#4f46e5',
  violet: '#7c3aed',
  pink: '#db2777',
  rose: '#e11d48',
  orange: '#ea580c',
  amber: '#d97706',
  emerald: '#059669',
  teal: '#0d9488',
  cyan: '#0891b2',
  graphite: '#4b5563',
};
const COLOR_ORDER = Object.keys(LABEL_COLORS) as AccentColor[];

const swatch = (color: AccentColor) => ({ '--label': LABEL_COLORS[color] ?? LABEL_COLORS.graphite }) as CSSProperties;

/* ───────── data ───────── */

export function useLabels() {
  return useQuery({ queryKey: qk.labels, queryFn: () => get<Label[]>('/labels'), staleTime: 30_000 });
}

export function useLabelMap() {
  const { data } = useLabels();
  return useMemo(() => new Map((data ?? []).map((l) => [l.id, l])), [data]);
}

export function useLabelMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.labels });
  };
  const create = useMutation({
    mutationFn: (input: LabelInput) => post<Label>('/labels', input),
    onSuccess: refresh,
    onError: (err) => toast.error("Couldn't create the label", { description: errorMessage(err) }),
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: LabelPatch & { id: string }) => patch<Label>(`/labels/${encodeURIComponent(id)}`, body),
    onSuccess: refresh,
    onError: (err) => toast.error("Couldn't update the label", { description: errorMessage(err) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del<{ ok: true }>(`/labels/${encodeURIComponent(id)}`),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: qk.messagesAll });
      void qc.invalidateQueries({ queryKey: qk.threadAll });
    },
    onError: (err) => toast.error("Couldn't delete the label", { description: errorMessage(err) }),
  });
  return { create, update, remove };
}

/** Next colour for a new label, cycling through the palette. */
export function nextLabelColor(labels: Label[] | undefined): AccentColor {
  return COLOR_ORDER[(labels?.length ?? 0) % COLOR_ORDER.length];
}

/* ───────── visuals ───────── */

export function LabelChip({ label, className }: { label: Label; className?: string }) {
  return (
    <span
      style={swatch(label.color)}
      title={label.name}
      className={cn(
        'inline-flex max-w-[11rem] items-center rounded-md px-1.5 text-[0.6875rem] leading-[1.15rem] font-semibold',
        'bg-[color-mix(in_srgb,var(--label)_14%,transparent)] text-[color-mix(in_srgb,var(--label)_72%,black)]',
        'dark:bg-[color-mix(in_srgb,var(--label)_28%,transparent)] dark:text-[color-mix(in_srgb,var(--label)_40%,white)]',
        className,
      )}
    >
      <span className="truncate">{label.name}</span>
    </span>
  );
}

/** Up to `max` chips, then "+N". */
export function LabelChips({ ids, labels, max = 2 }: { ids: string[]; labels: Map<string, Label>; max?: number }) {
  const known = ids.map((id) => labels.get(id)).filter((l): l is Label => !!l).sort((a, b) => a.sortOrder - b.sortOrder);
  if (!known.length) return null;
  return (
    <>
      {known.slice(0, max).map((l) => (
        <LabelChip key={l.id} label={l} />
      ))}
      {known.length > max && (
        <span className="rounded-md bg-fill-active px-1.5 text-[0.6875rem] leading-[1.15rem] font-semibold text-fg-2" title={known.slice(max).map((l) => l.name).join(', ')}>
          +{known.length - max}
        </span>
      )}
    </>
  );
}

export function LabelIcon({ color, className }: { color: AccentColor; className?: string }) {
  return <Tag style={swatch(color)} className={cn('text-[var(--label)] dark:text-[color-mix(in_srgb,var(--label)_60%,white)]', className)} strokeWidth={2.2} />;
}

/* ───────── picker (inside a Popover) ───────── */

export function LabelPicker({
  applied,
  partial,
  onToggle,
}: {
  /** Labels on every selected email */
  applied: Set<string>;
  /** Labels on only some of them */
  partial?: Set<string>;
  onToggle: (label: Label, add: boolean) => void;
}) {
  const { data: labels, isLoading } = useLabels();
  const { create } = useLabelMutations();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const q = query.trim().toLowerCase();
  const shown = (labels ?? []).filter((l) => !q || l.name.toLowerCase().includes(q));
  const exact = (labels ?? []).some((l) => l.name.toLowerCase() === q);

  const createFromQuery = async () => {
    const name = query.trim();
    if (!name || exact) return;
    const label = await create.mutateAsync({ name, color: nextLabelColor(labels) }).catch(() => null);
    if (label) {
      setQuery('');
      onToggle(label, true);
    }
  };

  return (
    <div className="flex flex-col" data-label-picker>
      <div className="relative px-1 pt-1 pb-1.5">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-fg-3" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (shown.length === 1 && q) onToggle(shown[0], !applied.has(shown[0].id));
              else void createFromQuery();
            }
          }}
          placeholder="Label as…"
          aria-label="Find or create a label"
          maxLength={60}
          className="h-9 w-full rounded-[10px] border border-input-border bg-input pr-2 pl-8 text-sm text-fg outline-none placeholder:text-fg-3 focus:border-accent"
        />
      </div>
      <div className="scroll-area max-h-64" role="listbox" aria-multiselectable>
        {isLoading && <p className="px-3 py-2 text-xs text-fg-3">Loading labels…</p>}
        {!isLoading && !labels?.length && !q && <p className="px-3 py-2 text-xs text-fg-3">No labels yet. Type a name to create one.</p>}
        {shown.map((l) => {
          const on = applied.has(l.id);
          const some = !on && !!partial?.has(l.id);
          return (
            <button
              key={l.id}
              type="button"
              role="option"
              aria-selected={on}
              onClick={() => onToggle(l, !on)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-fg transition-colors hover:bg-fill-hover"
            >
              <span
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center rounded-[5px] border-[1.5px]',
                  on || some ? 'border-accent bg-accent text-on-accent' : 'border-input-border bg-input text-transparent',
                )}
              >
                {some ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
              </span>
              <LabelIcon color={l.color} className="size-4 shrink-0" />
              <span className="flex-1 truncate">{l.name}</span>
            </button>
          );
        })}
      </div>
      {q && !exact && (
        <button
          type="button"
          onClick={() => void createFromQuery()}
          disabled={create.isPending}
          className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-accent-text transition-colors hover:bg-fill-hover disabled:opacity-50"
        >
          <Plus className="size-4" />
          <span className="truncate">Create “{query.trim()}”</span>
        </button>
      )}
    </div>
  );
}

/* ───────── create / edit dialog ───────── */

export function LabelDialog({ open, onClose, label }: { open: boolean; onClose: () => void; label?: Label | null }) {
  const { data: labels } = useLabels();
  const { create, update } = useLabelMutations();
  const [name, setName] = useState('');
  const [color, setColor] = useState<AccentColor>('blue');

  useEffect(() => {
    if (!open) return;
    setName(label?.name ?? '');
    setColor(label?.color ?? nextLabelColor(labels));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, label?.id]);

  const busy = create.isPending || update.isPending;
  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const ok = label
      ? await update.mutateAsync({ id: label.id, name: trimmed, color }).then(() => true).catch(() => false)
      : await create.mutateAsync({ name: trimmed, color }).then(() => true).catch(() => false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={label ? 'Edit label' : 'New label'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={!name.trim() || busy}>
            {label ? 'Save' : 'Create label'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Name">
          <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Clients" />
        </Field>
        <Field label="Colour">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Label colour">
            {COLOR_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={c}
                title={c}
                onClick={() => setColor(c)}
                style={swatch(c)}
                className={cn(
                  'flex size-8 items-center justify-center rounded-full bg-[var(--label)] text-white transition-transform active:scale-95',
                  color === c ? 'shadow-[0_0_0_2px_var(--glass-strong),0_0_0_4px_var(--label)]' : 'hover:scale-105',
                )}
              >
                {color === c && <Check className="size-4" strokeWidth={3} />}
              </button>
            ))}
          </div>
        </Field>
        {name.trim() && (
          <div className="flex items-center gap-2 text-xs text-fg-3">
            Preview <LabelChip label={{ id: 'preview', name: name.trim(), color, sortOrder: 0, unreadCount: 0 }} />
          </div>
        )}
      </form>
    </Modal>
  );
}
