import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { KeyRound, UsersRound, X } from 'lucide-react';
import type { Address, Contact, ContactGroup } from '@shared/types';
import { Avatar } from '@/components/ui';
import { useDebounced, useSettings } from '@/lib/hooks';
import { cn, isValidEmail, parseAddressList } from '@/lib/utils';
import { Floating } from './Floating';
import { useContactAutocomplete } from './composeApi';
import { addressKey, dedupeAddresses, formatAddressText } from './composeUtils';

export interface RecipientInputHandle {
  /** Commit any typed-but-uncommitted text and return the resulting list. */
  commit: () => Address[];
  focus: () => void;
}

export interface RecipientInputProps {
  label: string;
  value: Address[];
  onChange: (next: Address[]) => void;
  /** Addresses to flag with a "no key" marker (encryption on). */
  missingKeys?: Set<string>;
  trailing?: ReactNode;
  autoFocus?: boolean;
  placeholder?: string;
}

export const RecipientInput = forwardRef<RecipientInputHandle, RecipientInputProps>(function RecipientInput(
  { label, value, onChange, missingKeys, trailing, autoFocus, placeholder },
  ref,
) {
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [selectedChip, setSelectedChip] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const q = useDebounced(text.trim(), 140);
  const { data: contacts } = useContactAutocomplete(q);

  const { data: settings } = useSettings();
  const existing = useMemo(() => new Set(value.map(addressKey)), [value]);
  // Contact groups first (typing "care" offers the "Care team" group), then people.
  const suggestions = useMemo((): (Contact | ContactGroup)[] => {
    if (!text.trim()) return [];
    const needle = text.trim().toLowerCase();
    const groups = (settings?.contactGroups ?? []).filter((g) => g.name.toLowerCase().includes(needle)).slice(0, 3);
    const people = q ? (contacts ?? []).filter((c) => !existing.has(c.email.toLowerCase())).slice(0, 8 - groups.length) : [];
    return [...groups, ...people];
  }, [contacts, existing, text, q, settings?.contactGroups]);
  const showMenu = focused && !dismissed && suggestions.length > 0;

  const add = (addrs: Address[]) => {
    const next = dedupeAddresses([...value, ...addrs]);
    if (next.length !== value.length) onChange(next);
    return next;
  };

  const commitText = (raw = text): Address[] => {
    const parsed = parseAddressList(raw).filter((a) => a.address);
    setText('');
    setActive(0);
    if (!parsed.length) return value;
    return add(parsed);
  };

  const pickContact = (c: Contact | ContactGroup) => {
    add('members' in c ? c.members : [{ name: c.name, address: c.email }]);
    setText('');
    setActive(0);
    inputRef.current?.focus();
  };

  useImperativeHandle(ref, () => ({
    commit: () => (text.trim() ? commitText() : value),
    focus: () => inputRef.current?.focus(),
  }));

  const removeAt = (i: number) => {
    onChange(value.filter((_, idx) => idx !== i));
    setSelectedChip(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (showMenu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % suggestions.length : (a - 1 + suggestions.length) % suggestions.length));
      return;
    }
    if (e.key === 'Escape' && showMenu) {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
      return;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.metaKey && !e.ctrlKey) {
      if (showMenu && suggestions[active]) {
        e.preventDefault();
        pickContact(suggestions[active]);
        return;
      }
      if (text.trim()) {
        e.preventDefault();
        commitText();
        return;
      }
      if (e.key === 'Enter') e.preventDefault();
      return;
    }
    if (e.key === ',' || e.key === ';') {
      if (text.trim()) {
        e.preventDefault();
        commitText();
      } else e.preventDefault();
      return;
    }
    if (e.key === 'Backspace' && !text) {
      if (!value.length) return;
      e.preventDefault();
      if (selectedChip === null) setSelectedChip(value.length - 1);
      else removeAt(selectedChip);
      return;
    }
    if (selectedChip !== null && e.key !== 'Shift') setSelectedChip(null);
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    if (/[,;\n]/.test(pasted) || (isValidEmail(pasted) && !text)) {
      e.preventDefault();
      commitText(text + pasted);
    }
  };

  const editChip = (i: number) => {
    const a = value[i];
    onChange(value.filter((_, idx) => idx !== i));
    setText(formatAddressText(a));
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <div className="flex items-start gap-2 hairline-b">
      <label onClick={() => inputRef.current?.focus()} className="w-[3.25rem] shrink-0 cursor-text pt-[0.6rem] text-[0.8125rem] text-fg-2">
        {label}
      </label>
      <div ref={fieldRef} className="flex min-w-0 flex-1 cursor-text flex-wrap items-center gap-1.5 py-1.5" onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          inputRef.current?.focus();
        }
      }}>
        {value.map((a, i) => {
          const invalid = !isValidEmail(a.address);
          const noKey = !invalid && missingKeys?.has(addressKey(a));
          return (
            <span
              key={`${a.address}-${i}`}
              title={invalid ? `"${a.address}" is not a valid email address` : noKey ? `${formatAddressText(a)} — no public key` : formatAddressText(a)}
              onDoubleClick={() => editChip(i)}
              onClick={() => setSelectedChip(i)}
              className={cn(
                'group inline-flex h-7 max-w-full items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-1 text-[0.8125rem] transition-colors',
                invalid ? 'bg-danger/10 text-danger ring-1 ring-danger/35' : 'bg-fill text-fg hover:bg-fill-hover',
                selectedChip === i && !invalid && 'bg-accent-soft text-accent-text ring-1 ring-accent/40',
                selectedChip === i && invalid && 'ring-2',
              )}
            >
              <Avatar name={a.name || a.address} email={a.address} size={22} className={cn(invalid && 'opacity-60')} />
              <span className="truncate font-medium">{a.name || a.address}</span>
              {noKey && <KeyRound className="size-3.5 shrink-0 text-warning" strokeWidth={2} aria-label="No public key" />}
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Remove ${a.address}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  removeAt(i);
                }}
                className={cn('inline-flex size-5 items-center justify-center rounded-full text-fg-3 hover:bg-fill-active hover:text-fg', invalid && 'text-danger hover:text-danger')}
              >
                <X className="size-3" strokeWidth={2.4} />
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          value={text}
          autoFocus={autoFocus}
          aria-label={`${label} recipients`}
          placeholder={value.length ? '' : placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setDismissed(false);
            setSelectedChip(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setSelectedChip(null);
            if (text.trim()) commitText();
          }}
          autoComplete="off"
          spellCheck={false}
          className="h-7 min-w-[10ch] flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-3"
        />
      </div>
      {trailing && <div className="flex shrink-0 items-center gap-0.5 pt-1.5">{trailing}</div>}

      <Floating open={showMenu} onClose={() => setDismissed(true)} anchorRef={fieldRef} matchAnchorWidth preserveSelection>
        <div role="listbox" aria-label="Contact suggestions" className="flex max-h-72 flex-col overflow-y-auto">
          {suggestions.map((c, i) =>
            'members' in c ? (
              <button
                key={`g-${c.id}`}
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickContact(c)}
                className={cn('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors', i === active ? 'bg-fill-hover' : 'hover:bg-fill-hover')}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-text">
                  <UsersRound className="size-4" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium text-fg">{c.name}</span>
                  <span className="truncate text-xs text-fg-2">
                    Group · {c.members.length} {c.members.length === 1 ? 'person' : 'people'}
                  </span>
                </span>
              </button>
            ) : (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pickContact(c)}
              className={cn('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors', i === active ? 'bg-fill-hover' : 'hover:bg-fill-hover')}
            >
              <Avatar name={c.name || c.email} email={c.email} size={28} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-fg">{c.name || c.email}</span>
                {c.name && <span className="truncate text-xs text-fg-2">{c.email}</span>}
              </span>
            </button>
            ),
          )}
        </div>
      </Floating>
    </div>
  );
});
