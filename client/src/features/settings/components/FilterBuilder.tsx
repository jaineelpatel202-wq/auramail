import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { FlaskConical, Info, Paperclip, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, FilterAction, FilterCondition, FilterInput, Folder, MailFilter, MessageSummary } from '@shared/types';
import { Button, Checkbox, Field, IconButton, Input, Modal, SegmentedControl, Select, useConfirm } from '@/components/ui';
import { ApiError, errorMessage, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { CATEGORY_META, cn, displayName, formatListDate } from '@/lib/utils';
import { buildFolderTree, flattenTree } from './FolderTree';
import { ACTIONS, BOOL_OPERATORS, CATEGORIES, FIELDS, FilterSentence, TEXT_OPERATORS, autoFilterName, isBoolField } from './filterText';
import { spring } from './kit';

export interface FilterSeed {
  filter?: MailFilter;
  accountId?: string | null;
  sender?: string;
  domain?: string;
  subject?: string;
}

interface Draft {
  name: string;
  accountId: string | null;
  matchType: 'all' | 'any';
  conditions: FilterCondition[];
  actions: FilterAction[];
  stopProcessing: boolean;
  enabled: boolean;
}

function draftFromSeed(seed: FilterSeed): Draft {
  if (seed.filter) {
    const f = seed.filter;
    return { name: f.name, accountId: f.accountId, matchType: f.matchType, conditions: f.conditions.map((c) => ({ ...c })), actions: f.actions.map((a) => ({ ...a })), stopProcessing: f.stopProcessing, enabled: f.enabled };
  }
  const conditions: FilterCondition[] = [];
  if (seed.sender) conditions.push({ field: 'from', operator: 'contains', value: seed.sender });
  if (seed.domain) conditions.push({ field: 'sender_domain', operator: 'equals', value: seed.domain });
  if (seed.subject) conditions.push({ field: 'subject', operator: 'contains', value: seed.subject });
  if (!conditions.length) conditions.push({ field: 'from', operator: 'contains', value: '' });
  return { name: '', accountId: seed.accountId ?? null, matchType: 'all', conditions, actions: [{ type: 'move', folderId: '' }], stopProcessing: false, enabled: true };
}

function validateDraft(d: Draft): string | null {
  if (!d.conditions.length) return 'Add at least one condition';
  for (const c of d.conditions) {
    if (isBoolField(c.field)) continue;
    if (!c.value.trim()) return 'Fill in every condition value';
    if (c.operator === 'matches_regex') {
      try {
        new RegExp(c.value);
      } catch {
        return `“${c.value}” isn’t a valid pattern`;
      }
    }
  }
  if (!d.actions.length) return 'Add at least one action';
  if (d.actions.some((a) => a.type === 'move' && !a.folderId)) return 'Choose a folder to move messages to';
  if (d.actions.some((a) => a.type === 'forward' && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a.to.trim()))) return 'Enter a valid address to forward to';
  return null;
}

type TestResult = { matched: number; sample: MessageSummary[] };

export function FilterBuilder({ open, seed, accounts, folders, onClose }: { open: boolean; seed: FilterSeed | null; accounts: Account[]; folders: Folder[]; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftFromSeed({}));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Forwarding to a new address needs the account password (server-enforced).
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const initial = useRef('');
  const confirming = useRef(false);
  const keySeq = useRef(0);
  const newKey = () => `k${++keySeq.current}`;
  const [condKeys, setCondKeys] = useState<string[]>([]);
  const [actionKeys, setActionKeys] = useState<string[]>([]);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ids = { name: useId(), scope: useId() };
  const existing = seed?.filter;

  useEffect(() => {
    if (!open || !seed) return;
    const d = draftFromSeed(seed);
    setDraft(d);
    setCondKeys(d.conditions.map(newKey));
    setActionKeys(d.actions.map(newKey));
    initial.current = JSON.stringify(d);
    setError(null);
    setTest(null);
    setTestError(null);
  }, [open, seed]);

  const dirty = JSON.stringify(draft) !== initial.current;
  const set = (patchDraft: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patchDraft }));
    setError(null);
  };
  const problem = validateDraft(draft);

  const requestClose = async () => {
    if (confirming.current || saving) return;
    if (dirty) {
      confirming.current = true;
      const ok = await confirm({ title: 'Discard this filter?', description: 'Your changes haven’t been saved.', confirmLabel: 'Discard', danger: true });
      confirming.current = false;
      if (!ok) return;
    }
    onClose();
  };

  const changeScope = (accountId: string | null) => {
    setDraft((d) => ({
      ...d,
      accountId,
      // A folder from another account can't be a target any more.
      actions: d.actions.map((a) => (a.type === 'move' && accountId && folders.find((f) => f.id === a.folderId)?.accountId !== accountId ? { ...a, folderId: '' } : a)),
    }));
    setTest(null);
  };

  const runTest = async () => {
    const condProblem = draft.conditions.some((c) => !isBoolField(c.field) && !c.value.trim());
    if (condProblem) return setTestError('Fill in every condition value first');
    setTesting(true);
    setTestError(null);
    try {
      setTest(await post<TestResult>('/filters/test', { accountId: draft.accountId ?? undefined, matchType: draft.matchType, conditions: draft.conditions }));
    } catch (err) {
      setTestError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (problem) return setError(problem);
    setSaving(true);
    const body: FilterInput = {
      name: draft.name.trim() || autoFilterName(draft.conditions),
      accountId: draft.accountId,
      matchType: draft.matchType,
      conditions: draft.conditions.map((c) => (isBoolField(c.field) ? { ...c, value: '' } : { ...c, value: c.value.trim() })),
      actions: draft.actions,
      stopProcessing: draft.stopProcessing,
      enabled: draft.enabled,
    };
    try {
      const payload = password ? { ...body, currentPassword: password } : body;
      const saved = existing ? await patch<MailFilter>(`/filters/${existing.id}`, payload) : await post<MailFilter>('/filters', payload);
      await qc.invalidateQueries({ queryKey: qk.filters });
      onClose();
      toast.success(existing ? 'Filter saved' : 'Filter created', {
        description: 'It runs automatically on new mail during sync.',
        action: {
          label: 'Run on existing mail',
          onClick: () => {
            const id = toast.loading('Applying filter…');
            post<{ matched: number; affected: number }>(`/filters/${saved.id}/run`, {})
              .then((r) => {
                toast.success(`Applied to ${r.affected.toLocaleString()} message${r.affected === 1 ? '' : 's'}`, { id, description: `${r.matched.toLocaleString()} matched.` });
                qc.invalidateQueries({ queryKey: qk.filters });
                qc.invalidateQueries({ queryKey: qk.messagesAll });
              })
              .catch((err) => toast.error('Couldn’t run the filter', { id, description: errorMessage(err) }));
          },
        },
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && (err.details as { passwordRequired?: boolean } | undefined)?.passwordRequired) {
        setNeedsPassword(true);
      }
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const updateCondition = (i: number, next: FilterCondition) => {
    set({ conditions: draft.conditions.map((c, idx) => (idx === i ? next : c)) });
    setTest(null);
  };
  const updateAction = (i: number, next: FilterAction) => set({ actions: draft.actions.map((a, idx) => (idx === i ? next : a)) });

  const usedTypes = new Set(draft.actions.map((a) => a.type));
  const canAddAction = ACTIONS.some((a) => !usedTypes.has(a.type) || (a.type === 'move' && !draft.accountId) || a.type === 'forward');

  const addAction = () => {
    const nextType = ACTIONS.find((a) => !usedTypes.has(a.type))?.type ?? 'move';
    set({ actions: [...draft.actions, blankAction(nextType)] });
    setActionKeys((k) => [...k, newKey()]);
  };

  const scopeAccount = accounts.find((a) => a.id === draft.accountId);

  return (
    <Modal
      open={open}
      onClose={requestClose}
      size="xl"
      title={existing ? 'Edit filter' : 'New filter'}
      description="Filters run on new mail as it syncs, in priority order."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <Checkbox checked={draft.enabled} onChange={(v) => set({ enabled: v })} label="Enabled" />
          <div className="flex items-center gap-3">
            {needsPassword && (
              <Input
                type="password"
                autoComplete="current-password"
                aria-label="Your password"
                placeholder="Your password"
                className="w-44"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && save()}
              />
            )}
            {error && <span className="text-[0.8125rem] font-medium text-danger">{error}</span>}
            <Button variant="ghost" onClick={requestClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={save}>
              {existing ? 'Save filter' : 'Create filter'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-6 pt-1 pb-2">
        <div className="grid gap-4 sm:grid-cols-[1fr_300px]">
          <Field label="Name" htmlFor={ids.name} hint={draft.name.trim() ? undefined : `Leave blank to use “${autoFilterName(draft.conditions)}”`}>
            <Input id={ids.name} value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Acme invoices" />
          </Field>
          <Field label="Applies to" htmlFor={ids.scope}>
            <Select id={ids.scope} value={draft.accountId ?? ''} onChange={(e) => changeScope(e.target.value || null)}>
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName ? `${a.displayName} — ${a.email}` : a.email}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {/* Conditions */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-fg">
            <span className="font-semibold">If a message matches</span>
            <SegmentedControl
              size="sm"
              value={draft.matchType}
              onChange={(v) => {
                set({ matchType: v });
                setTest(null);
              }}
              options={[
                { value: 'all', label: 'all' },
                { value: 'any', label: 'any' },
              ]}
            />
            <span className="font-semibold">of these conditions</span>
          </div>
          <div className="flex flex-col gap-2">
            <AnimatePresence initial={false}>
              {draft.conditions.map((c, i) => (
                <motion.div key={condKeys[i] ?? i} layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring}>
                  <ConditionRow
                    index={i}
                    condition={c}
                    onChange={(next) => updateCondition(i, next)}
                    onRemove={
                      draft.conditions.length > 1
                        ? () => {
                            set({ conditions: draft.conditions.filter((_, idx) => idx !== i) });
                            setCondKeys((k) => k.filter((_, idx) => idx !== i));
                            setTest(null);
                          }
                        : undefined
                    }
                    joiner={i > 0 ? (draft.matchType === 'all' ? 'and' : 'or') : null}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <div>
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => {
                set({ conditions: [...draft.conditions, { field: 'subject', operator: 'contains', value: '' }] });
                setCondKeys((k) => [...k, newKey()]);
              }}>
              Add condition
            </Button>
          </div>
        </section>

        {/* Actions */}
        <section className="flex flex-col gap-3">
          <span className="text-sm font-semibold text-fg">Then</span>
          <div className="flex flex-col gap-2">
            <AnimatePresence initial={false}>
              {draft.actions.map((a, i) => (
                <motion.div key={actionKeys[i] ?? i} layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring}>
                  <ActionRow
                    action={a}
                    usedTypes={usedTypes}
                    allowDuplicateMove={!draft.accountId}
                    accountId={draft.accountId}
                    accounts={accounts}
                    folders={folders}
                    onChange={(next) => updateAction(i, next)}
                    onRemove={
                      draft.actions.length > 1
                        ? () => {
                            set({ actions: draft.actions.filter((_, idx) => idx !== i) });
                            setActionKeys((k) => k.filter((_, idx) => idx !== i));
                          }
                        : undefined
                    }
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          {!draft.accountId && draft.actions.some((a) => a.type === 'move') && accounts.length > 1 && (
            <p className="flex items-start gap-2 text-xs leading-relaxed text-fg-2">
              <Info className="mt-px size-3.5 shrink-0 text-info" />
              Folders belong to one account, so a move only applies to matching messages from that folder’s account. Add another “Move to folder” action to cover other accounts.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={addAction} disabled={!canAddAction}>
              Add action
            </Button>
            <Checkbox checked={draft.stopProcessing} onChange={(v) => set({ stopProcessing: v })} label="Stop processing more rules after this one" />
          </div>
        </section>

        {/* Summary + test */}
        <section className="flex flex-col gap-3 rounded-[16px] border border-separator bg-fill px-4 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-fg-3">Summary{scopeAccount ? ` · ${scopeAccount.email}` : ' · all accounts'}</div>
              <div className="mt-1">
                <FilterSentence filter={{ ...draft, conditions: draft.conditions.map((c) => ({ ...c, value: c.value || '…' })) }} folders={folders} accounts={accounts} />
              </div>
            </div>
            <Button size="sm" icon={<FlaskConical className="size-3.5" />} loading={testing} onClick={runTest}>
              Test on recent mail
            </Button>
          </div>
          {testError && <p className="text-[0.8125rem] font-medium text-danger">{testError}</p>}
          <AnimatePresence initial={false}>
            {test && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={spring} className="overflow-hidden">
                <div className="flex flex-col gap-2 border-t border-separator pt-3">
                  <p className="text-sm text-fg">
                    Would match <span className="font-semibold">{test.matched.toLocaleString()}</span> of the last 500 messages.
                  </p>
                  {test.sample.length > 0 && (
                    <ul className="flex flex-col divide-y divide-separator overflow-hidden rounded-[12px] border border-separator bg-glass-strong">
                      {test.sample.slice(0, 8).map((m) => {
                        const acct = accounts.find((a) => a.id === m.accountId);
                        return (
                          <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                            <span className="size-2 shrink-0 rounded-full" style={{ background: acct?.color ?? 'var(--fill-active)' }} title={acct?.email} />
                            <span className="w-40 shrink-0 truncate text-[0.8125rem] font-medium text-fg">{displayName(m.from)}</span>
                            <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-fg-2">{m.subject || '(no subject)'}</span>
                            {m.hasAttachments && <Paperclip className="size-3.5 shrink-0 text-fg-3" />}
                            <span className="shrink-0 text-xs text-fg-3 tabular-nums">{formatListDate(m.date)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>
    </Modal>
  );
}

function blankAction(type: FilterAction['type']): FilterAction {
  if (type === 'move') return { type: 'move', folderId: '' };
  if (type === 'categorize') return { type: 'categorize', category: 'work' };
  if (type === 'forward') return { type: 'forward', to: '' };
  return { type } as FilterAction;
}

function ConditionRow({ index, condition, onChange, onRemove, joiner }: { index: number; condition: FilterCondition; onChange: (c: FilterCondition) => void; onRemove?: () => void; joiner: string | null }) {
  const bool = isBoolField(condition.field);
  const field = FIELDS.find((f) => f.value === condition.field);
  let regexError: string | null = null;
  if (condition.operator === 'matches_regex' && condition.value) {
    try {
      new RegExp(condition.value);
    } catch {
      regexError = 'Invalid pattern';
    }
  }
  return (
    <div className="flex flex-wrap items-start gap-2 rounded-[12px] border border-separator bg-fill p-2 sm:flex-nowrap">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center text-xs font-semibold text-fg-3">{joiner ?? 'if'}</span>
      <Select
        aria-label={`Condition ${index + 1} field`}
        className="w-40 shrink-0"
        value={condition.field}
        onChange={(e) => {
          const nextField = e.target.value as FilterCondition['field'];
          const nextBool = isBoolField(nextField);
          onChange({ field: nextField, operator: nextBool ? 'is_true' : bool ? 'contains' : condition.operator, value: nextBool ? '' : condition.value });
        }}
      >
        {FIELDS.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </Select>
      <Select aria-label={`Condition ${index + 1} operator`} className={cn('shrink-0', bool ? 'w-24' : 'w-48')} value={condition.operator} onChange={(e) => onChange({ ...condition, operator: e.target.value as FilterCondition['operator'] })}>
        {(bool ? BOOL_OPERATORS : TEXT_OPERATORS).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      {!bool ? (
        <div className="flex min-w-[160px] flex-1 flex-col gap-1">
          <Input
            aria-label={`Condition ${index + 1} value`}
            value={condition.value}
            onChange={(e) => onChange({ ...condition, value: e.target.value })}
            placeholder={condition.operator === 'matches_regex' ? '^invoice-\\d+' : field?.placeholder}
            invalid={!!regexError}
            className={cn(condition.operator === 'matches_regex' && 'font-mono')}
            spellCheck={false}
          />
          {regexError && <span className="text-xs font-medium text-danger">{regexError}</span>}
        </div>
      ) : (
        <span className="flex h-9 flex-1 items-center text-[0.8125rem] text-fg-2">{condition.operator === 'is_false' ? 'Messages without attachments' : 'Messages with at least one attachment'}</span>
      )}
      {onRemove ? (
        <IconButton label="Remove condition" onClick={onRemove}>
          <X />
        </IconButton>
      ) : (
        <span className="size-9 shrink-0" />
      )}
    </div>
  );
}

function ActionRow({
  action,
  usedTypes,
  allowDuplicateMove,
  accountId,
  accounts,
  folders,
  onChange,
  onRemove,
}: {
  action: FilterAction;
  usedTypes: Set<FilterAction['type']>;
  allowDuplicateMove: boolean;
  accountId: string | null;
  accounts: Account[];
  folders: Folder[];
  onChange: (a: FilterAction) => void;
  onRemove?: () => void;
}) {
  const meta = ACTIONS.find((a) => a.type === action.type) ?? ACTIONS[0];
  const Icon = meta.icon;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-separator bg-fill p-2 sm:flex-nowrap">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-accent-soft text-accent-text">
        <Icon className="size-4" />
      </span>
      <Select aria-label="Action" className="w-48 shrink-0" value={action.type} onChange={(e) => onChange(blankAction(e.target.value as FilterAction['type']))}>
        {ACTIONS.map((a) => (
          <option key={a.type} value={a.type} disabled={a.type !== action.type && usedTypes.has(a.type) && !(a.type === 'move' && allowDuplicateMove) && a.type !== 'forward'}>
            {a.label}
          </option>
        ))}
      </Select>
      <div className="min-w-[160px] flex-1">
        {action.type === 'move' && <FolderSelect accountId={accountId} accounts={accounts} folders={folders} value={action.folderId} onChange={(folderId) => onChange({ type: 'move', folderId })} />}
        {action.type === 'categorize' && (
          <Select aria-label="Category" value={action.category} onChange={(e) => onChange({ type: 'categorize', category: e.target.value as typeof action.category })}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_META[c].label}
              </option>
            ))}
          </Select>
        )}
        {action.type === 'mark_spam' && <span className="text-[0.8125rem] text-fg-2">Moves to Junk and trains the spam classifier</span>}
        {action.type === 'no_notify' && <span className="text-[0.8125rem] text-fg-2">Deliver silently — no push or in-app alert</span>}
        {action.type === 'forward' && (
          <Input
            type="email"
            aria-label="Forward to address"
            placeholder="someone@example.com"
            value={action.to}
            onChange={(e) => onChange({ type: 'forward', to: e.target.value })}
          />
        )}
      </div>
      {onRemove ? (
        <IconButton label="Remove action" onClick={onRemove}>
          <X />
        </IconButton>
      ) : (
        <span className="size-9 shrink-0" />
      )}
    </div>
  );
}

export function FolderSelect({ accountId, accounts, folders, value, onChange }: { accountId: string | null; accounts: Account[]; folders: Folder[]; value: string; onChange: (folderId: string) => void }) {
  const groups = useMemo(() => {
    const scoped = accountId ? accounts.filter((a) => a.id === accountId) : accounts;
    return scoped.map((a) => ({ account: a, items: flattenTree(buildFolderTree(folders.filter((f) => f.accountId === a.id))) }));
  }, [accountId, accounts, folders]);

  const pad = (depth: number) => '  '.repeat(depth);

  return (
    <Select aria-label="Destination folder" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>
        Choose a folder…
      </option>
      {groups.map(({ account, items }) =>
        accountId ? (
          items.map(({ folder, depth }) => (
            <option key={folder.id} value={folder.id} disabled={!folder.selectable}>
              {`${pad(depth)}${folder.name}`}
            </option>
          ))
        ) : (
          <optgroup key={account.id} label={account.displayName ? `${account.displayName} — ${account.email}` : account.email}>
            {items.length === 0 && <option disabled>No folders synced yet</option>}
            {items.map(({ folder, depth }) => (
              <option key={folder.id} value={folder.id} disabled={!folder.selectable}>
                {`${pad(depth)}${folder.name}`}
              </option>
            ))}
          </optgroup>
        ),
      )}
    </Select>
  );
}
