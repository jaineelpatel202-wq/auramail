import { useEffect, useMemo, useState } from 'react';
import { Ban, Pencil, Plus, Trash2, UsersRound, X, Zap } from 'lucide-react';
import type { ContactGroup, MailCategory, MailTemplate, QuickStep, QuickStepAction } from '@shared/types';
import { Button, Checkbox, IconButton, Input, Modal, Select, Textarea } from '@/components/ui';
import { useAccounts, useFolders } from '@/lib/hooks';
import { CATEGORY_META } from '@/lib/utils';
import { useLabels } from '@/features/mail/labels';
import { MiniEditor } from '@/features/organize/MiniEditor';
import { QUICK_ACTION_LABEL } from '@/features/organize/quickSteps';
import { toLocalInput } from '@/features/organize/organizeApi';
import type { SectionProps } from '../SettingsWindow';
import { AutosaveInput, LoadError, RowsSkeleton, SectionPage, SettingRow, SettingsCard, SettingsGroup, ToggleRow, Reveal } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';

const newId = () => Math.random().toString(36).slice(2, 12);
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

/* ───────── Automatic replies ───────── */

export function AutoReplySection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const { data: accounts } = useAccounts();
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    if (settings && html === null) setHtml(settings.autoReply.html);
  }, [settings, html]);
  useEffect(() => {
    if (!settings || html === null || html === settings.autoReply.html) return;
    const t = setTimeout(() => save({ autoReply: { html } }), 900);
    return () => clearTimeout(t);
  }, [html, settings, save]);
  if (!settings) return <SectionPage id="autoreply">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const ar = settings.autoReply;
  const active = ar.enabled && (!ar.scheduled || ((!ar.startAt || ar.startAt <= Date.now()) && (!ar.endAt || ar.endAt >= Date.now())));

  return (
    <SectionPage id="autoreply">
      <SettingsGroup>
        <SettingsCard>
          <ToggleRow
            label="Send automatic replies"
            description={ar.enabled ? (active ? 'On — people who email you get your reply once.' : 'Scheduled — replies start at the time you set.') : 'Off'}
            checked={ar.enabled}
            onChange={(v) => save({ autoReply: { enabled: v } })}
          />
          <Reveal show={ar.enabled}>
            <ToggleRow label="Only send during a time period" checked={ar.scheduled} onChange={(v) => save({ autoReply: { scheduled: v } })} />
            <Reveal show={ar.scheduled}>
              <SettingRow
                label="Start"
                control={
                  <Input
                    type="datetime-local"
                    value={ar.startAt ? toLocalInput(ar.startAt) : ''}
                    onChange={(e) => save({ autoReply: { startAt: e.target.value ? new Date(e.target.value).getTime() : null } })}
                  />
                }
              />
              <SettingRow
                label="End"
                control={
                  <Input
                    type="datetime-local"
                    value={ar.endAt ? toLocalInput(ar.endAt) : ''}
                    onChange={(e) => save({ autoReply: { endAt: e.target.value ? new Date(e.target.value).getTime() : null } })}
                  />
                }
              />
            </Reveal>
            <ToggleRow
              label="Only reply to people in my contacts"
              description="Contacts you have written to or added yourself."
              checked={ar.contactsOnly}
              onChange={(v) => save({ autoReply: { contactsOnly: v } })}
            />
          </Reveal>
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Message" description="Each sender gets it once per period. Newsletters, no-reply addresses and other automatic mail never get one.">
        <SettingsCard className="flex flex-col gap-3 p-4">
          <AutosaveInput value={ar.subject} onSave={(v) => save({ autoReply: { subject: v } })} placeholder="Subject (e.g. Out of office)" aria-label="Subject" />
          {html !== null && <MiniEditor html={html} onChange={setHtml} placeholder="Your automatic reply" />}
        </SettingsCard>
      </SettingsGroup>

      {(accounts?.length ?? 0) > 1 && (
        <SettingsGroup title="Mailboxes" description="Which linked mailboxes answer. None ticked means all of them.">
          <SettingsCard className="flex flex-col gap-2 p-4">
            {accounts!.map((a) => (
              <Checkbox
                key={a.id}
                checked={ar.accountIds.includes(a.id)}
                label={a.displayName ? `${a.displayName} · ${a.email}` : a.email}
                onChange={(on) => save({ autoReply: { accountIds: on ? [...ar.accountIds, a.id] : ar.accountIds.filter((x) => x !== a.id) } })}
              />
            ))}
          </SettingsCard>
        </SettingsGroup>
      )}
    </SectionPage>
  );
}

/* ───────── Templates ───────── */

export function TemplatesSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const [editing, setEditing] = useState<MailTemplate | null>(null);
  if (!settings) return <SectionPage id="templates">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const list = settings.templates;
  const commit = (t: MailTemplate) => {
    const exists = list.some((x) => x.id === t.id);
    save({ templates: exists ? list.map((x) => (x.id === t.id ? t : x)) : [...list, t] });
  };
  return (
    <SectionPage
      id="templates"
      actions={
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ id: newId(), name: '', subject: '', html: '' })}>
          New template
        </Button>
      }
    >
      <SettingsGroup>
        <SettingsCard>
          {list.length === 0 && <p className="px-4 py-6 text-center text-sm text-fg-2">No templates yet. Write one here, or use “Save as template” in the composer.</p>}
          {list.map((t) => (
            <SettingRow
              key={t.id}
              label={t.name}
              description={t.subject || 'No subject'}
              control={
                <>
                  <IconButton label={`Edit ${t.name}`} size="sm" onClick={() => setEditing(t)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Delete ${t.name}`} size="sm" onClick={() => save({ templates: list.filter((x) => x.id !== t.id) })}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
          ))}
        </SettingsCard>
      </SettingsGroup>
      <TemplateEditor template={editing} onClose={() => setEditing(null)} onSave={commit} />
    </SectionPage>
  );
}

export function TemplateEditor({ template, onClose, onSave }: { template: MailTemplate | null; onClose: () => void; onSave: (t: MailTemplate) => void }) {
  const [draft, setDraft] = useState<MailTemplate | null>(template);
  useEffect(() => setDraft(template), [template]);
  return (
    <Modal
      open={!!template}
      onClose={onClose}
      title={template?.name ? 'Edit template' : 'New template'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!draft?.name.trim()}
            onClick={() => {
              if (!draft) return;
              onSave({ ...draft, name: draft.name.trim() });
              onClose();
            }}
          >
            Save template
          </Button>
        </>
      }
    >
      {draft && (
        <div className="flex flex-col gap-3 px-6 pb-2">
          <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Template name" aria-label="Template name" autoFocus />
          <Input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} placeholder="Subject (optional)" aria-label="Subject" />
          <MiniEditor html={draft.html} onChange={(html) => setDraft((d) => (d ? { ...d, html } : d))} placeholder="Template text" />
        </div>
      )}
    </Modal>
  );
}

/* ───────── Quick steps ───────── */

const ACTION_TYPES = Object.keys(QUICK_ACTION_LABEL) as QuickStepAction['type'][];

function defaultAction(type: QuickStepAction['type']): QuickStepAction {
  switch (type) {
    case 'move':
      return { type, folderId: '' };
    case 'categorize':
      return { type, category: 'work' };
    case 'label':
      return { type, labelId: '' };
    case 'snooze':
      return { type, hours: 24 };
    case 'forward':
      return { type, to: '' };
    default:
      return { type };
  }
}

function actionValid(a: QuickStepAction) {
  if (a.type === 'move') return !!a.folderId;
  if (a.type === 'label') return !!a.labelId;
  if (a.type === 'forward') return EMAIL.test(a.to);
  return true;
}

export function QuickStepsSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const [editing, setEditing] = useState<QuickStep | null>(null);
  if (!settings) return <SectionPage id="quicksteps">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const list = settings.quickSteps;
  return (
    <SectionPage
      id="quicksteps"
      actions={
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ id: newId(), name: '', actions: [{ type: 'read' }, { type: 'archive' }] })}>
          New quick step
        </Button>
      }
    >
      <SettingsGroup description="Run them from the ⚡ button in the mail toolbar.">
        <SettingsCard>
          {list.length === 0 && <p className="px-4 py-6 text-center text-sm text-fg-2">No quick steps yet.</p>}
          {list.map((q) => (
            <SettingRow
              key={q.id}
              icon={<Zap className="size-[18px] text-fg-2" />}
              label={q.name}
              description={q.actions.map((a) => QUICK_ACTION_LABEL[a.type]).join(' → ')}
              control={
                <>
                  <IconButton label={`Edit ${q.name}`} size="sm" onClick={() => setEditing(q)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Delete ${q.name}`} size="sm" onClick={() => save({ quickSteps: list.filter((x) => x.id !== q.id) })}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
          ))}
        </SettingsCard>
      </SettingsGroup>
      <QuickStepEditor
        step={editing}
        onClose={() => setEditing(null)}
        onSave={(q) => save({ quickSteps: list.some((x) => x.id === q.id) ? list.map((x) => (x.id === q.id ? q : x)) : [...list, q] })}
      />
    </SectionPage>
  );
}

function QuickStepEditor({ step, onClose, onSave }: { step: QuickStep | null; onClose: () => void; onSave: (q: QuickStep) => void }) {
  const [draft, setDraft] = useState<QuickStep | null>(step);
  useEffect(() => setDraft(step), [step]);
  const { data: folders } = useFolders();
  const { data: accounts } = useAccounts();
  const { data: labels } = useLabels();
  const accountName = (id: string) => accounts?.find((a) => a.id === id)?.email ?? '';
  const valid = !!draft?.name.trim() && draft.actions.length > 0 && draft.actions.every(actionValid);
  const setAction = (i: number, a: QuickStepAction) => draft && setDraft({ ...draft, actions: draft.actions.map((x, j) => (j === i ? a : x)) });

  return (
    <Modal
      open={!!step}
      onClose={onClose}
      title={step?.name ? 'Edit quick step' : 'New quick step'}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => {
              if (!draft) return;
              onSave({ ...draft, name: draft.name.trim() });
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      {draft && (
        <div className="flex flex-col gap-3 px-6 pb-2">
          <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Name, e.g. “To clients folder”" aria-label="Name" autoFocus />
          {draft.actions.map((a, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select value={a.type} onChange={(e) => setAction(i, defaultAction(e.target.value as QuickStepAction['type']))} aria-label={`Action ${i + 1}`} className="w-44">
                {ACTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {QUICK_ACTION_LABEL[t]}
                  </option>
                ))}
              </Select>
              {a.type === 'move' && (
                <Select value={a.folderId} onChange={(e) => setAction(i, { type: 'move', folderId: e.target.value })} aria-label="Folder" className="flex-1">
                  <option value="">Choose a folder…</option>
                  {(folders ?? [])
                    .filter((f) => f.selectable)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.path} {accounts && accounts.length > 1 ? `· ${accountName(f.accountId)}` : ''}
                      </option>
                    ))}
                </Select>
              )}
              {a.type === 'categorize' && (
                <Select value={a.category} onChange={(e) => setAction(i, { type: 'categorize', category: e.target.value as MailCategory })} aria-label="Category" className="flex-1">
                  {(Object.keys(CATEGORY_META) as MailCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_META[c].label}
                    </option>
                  ))}
                </Select>
              )}
              {a.type === 'label' && (
                <Select value={a.labelId} onChange={(e) => setAction(i, { type: 'label', labelId: e.target.value })} aria-label="Label" className="flex-1">
                  <option value="">Choose a label…</option>
                  {(labels ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              )}
              {a.type === 'snooze' && (
                <Select value={String(a.hours)} onChange={(e) => setAction(i, { type: 'snooze', hours: Number(e.target.value) })} aria-label="Snooze for" className="flex-1">
                  {[3, 24, 72, 168].map((h) => (
                    <option key={h} value={h}>
                      {h < 24 ? `${h} hours` : h === 168 ? '1 week' : `${h / 24} day${h === 24 ? '' : 's'}`}
                    </option>
                  ))}
                </Select>
              )}
              {a.type === 'forward' && (
                <Input value={a.to} onChange={(e) => setAction(i, { type: 'forward', to: e.target.value.trim() })} placeholder="name@example.com" aria-label="Forward to" className="flex-1" />
              )}
              {!['move', 'categorize', 'label', 'snooze', 'forward'].includes(a.type) && <span className="flex-1" />}
              <IconButton label="Remove action" size="sm" disabled={draft.actions.length === 1} onClick={() => setDraft({ ...draft, actions: draft.actions.filter((_, j) => j !== i) })}>
                <X />
              </IconButton>
            </div>
          ))}
          {draft.actions.length < 10 && (
            <Button variant="ghost" size="sm" icon={<Plus className="size-4" />} onClick={() => setDraft({ ...draft, actions: [...draft.actions, { type: 'flag' }] })} className="self-start">
              Add action
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ───────── Contact groups ───────── */

function parseAddresses(text: string) {
  const out: { name: string; address: string }[] = [];
  for (const part of text.split(/[,;\n]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = p.match(/^(.*)<([^>]+)>$/);
    const address = (m ? m[2] : p).trim();
    const name = (m ? m[1] : '').trim().replace(/^"|"$/g, '');
    if (EMAIL.test(address)) out.push({ name, address });
  }
  return out;
}

export function ContactGroupsSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const [editing, setEditing] = useState<{ group: ContactGroup; text: string } | null>(null);
  if (!settings) return <SectionPage id="groups">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const list = settings.contactGroups;
  const parsed = editing ? parseAddresses(editing.text) : [];
  return (
    <SectionPage
      id="groups"
      actions={
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ group: { id: newId(), name: '', members: [] }, text: '' })}>
          New group
        </Button>
      }
    >
      <SettingsGroup description="Type a group's name in To, Cc or Bcc and everyone in it is added.">
        <SettingsCard>
          {list.length === 0 && <p className="px-4 py-6 text-center text-sm text-fg-2">No contact groups yet.</p>}
          {list.map((g) => (
            <SettingRow
              key={g.id}
              icon={<UsersRound className="size-[18px] text-fg-2" />}
              label={g.name}
              description={`${g.members.length} ${g.members.length === 1 ? 'person' : 'people'} · ${g.members
                .slice(0, 3)
                .map((m) => m.name || m.address)
                .join(', ')}${g.members.length > 3 ? '…' : ''}`}
              control={
                <>
                  <IconButton
                    label={`Edit ${g.name}`}
                    size="sm"
                    onClick={() => setEditing({ group: g, text: g.members.map((m) => (m.name ? `${m.name} <${m.address}>` : m.address)).join('\n') })}
                  >
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Delete ${g.name}`} size="sm" onClick={() => save({ contactGroups: list.filter((x) => x.id !== g.id) })}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
          ))}
        </SettingsCard>
      </SettingsGroup>
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title="Contact group"
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!editing?.group.name.trim() || parsed.length === 0}
              onClick={() => {
                if (!editing) return;
                const g = { ...editing.group, name: editing.group.name.trim(), members: parsed };
                save({ contactGroups: list.some((x) => x.id === g.id) ? list.map((x) => (x.id === g.id ? g : x)) : [...list, g] });
                setEditing(null);
              }}
            >
              Save group
            </Button>
          </>
        }
      >
        {editing && (
          <div className="flex flex-col gap-3 px-6 pb-2">
            <Input value={editing.group.name} onChange={(e) => setEditing({ ...editing, group: { ...editing.group, name: e.target.value } })} placeholder="Group name, e.g. Care team" aria-label="Group name" autoFocus />
            <Textarea
              value={editing.text}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
              rows={8}
              placeholder={'One per line, or separated by commas:\nPriya Shah <priya@example.com>\nteam@example.com'}
              aria-label="Members"
            />
            <p className="text-xs text-fg-3">{parsed.length} valid address{parsed.length === 1 ? '' : 'es'}</p>
          </div>
        )}
      </Modal>
    </SectionPage>
  );
}

/* ───────── Blocked senders ───────── */

export function BlockedSendersSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const [entry, setEntry] = useState('');
  const sorted = useMemo(() => [...(settings?.blockedSenders ?? [])].sort(), [settings?.blockedSenders]);
  if (!settings) return <SectionPage id="blocked">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const value = entry.trim().toLowerCase();
  const ok = /^@[a-z0-9.-]+\.[a-z0-9-]+$/.test(value) || EMAIL.test(value);
  return (
    <SectionPage id="blocked">
      <SettingsGroup title="Blocked senders" description="Email from these addresses or domains goes straight to Junk.">
        <SettingsCard>
          <form
            className="flex gap-2 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!ok || sorted.includes(value)) return;
              save({ blockedSenders: [...settings.blockedSenders, value] });
              setEntry('');
            }}
          >
            <Input value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="name@example.com or @example.com" aria-label="Address or domain to block" className="flex-1" />
            <Button type="submit" disabled={!ok} icon={<Ban className="size-4" />}>
              Block
            </Button>
          </form>
          {sorted.length === 0 && <p className="px-4 pb-5 text-sm text-fg-2">Nobody is blocked.</p>}
          {sorted.map((b) => (
            <SettingRow
              key={b}
              label={b}
              description={b.startsWith('@') ? 'Whole domain' : undefined}
              control={
                <Button size="sm" variant="ghost" onClick={() => save({ blockedSenders: settings.blockedSenders.filter((x) => x !== b) })}>
                  Unblock
                </Button>
              }
            />
          ))}
        </SettingsCard>
      </SettingsGroup>
      <SettingsGroup title="Report phishing" description="Where “Report phishing” forwards a suspicious email. Leave empty to only move it to Junk and block the sender.">
        <SettingsCard className="p-4">
          <AutosaveInput
            value={settings.phishingReportAddress}
            onSave={(v) => save({ phishingReportAddress: v.trim() })}
            validate={(v) => (v.trim() === '' || EMAIL.test(v.trim()) ? null : 'Enter an email address')}
            placeholder="report@phishing.gov.uk"
            aria-label="Phishing report address"
          />
        </SettingsCard>
      </SettingsGroup>
    </SectionPage>
  );
}
