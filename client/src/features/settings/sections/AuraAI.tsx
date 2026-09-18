import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Brain, Download, GraduationCap, Plus, Search, StickyNote, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { AIStatus, AuraLesson, AuraNote, AuraStats, GemmaModelInfo, UserSettings } from '@shared/types';
import { Badge, Button, IconButton, Input, Select } from '@/components/ui';
import { del, errorMessage, get, post } from '@/lib/api';
import { useAccounts } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { Callout, SettingRow, SettingsCard, SettingsGroup, ToggleRow } from '../components/kit';

const auraKey = ['ai', 'aura'] as const;

const mb = (n: number) => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`);

/* ───────────── Gemma (inside the engine option card) ───────────── */

export function GemmaPanel({ ai, status, isAdmin, saveAI }: { ai: UserSettings['ai']; status?: AIStatus; isAdmin: boolean; saveAI: (p: Partial<UserSettings['ai']>) => void }) {
  const qc = useQueryClient();
  const modelId = useId();
  const g = status?.gemma;
  const chat = g?.models.filter((m) => m.kind === 'chat') ?? [];
  const embed = g?.models.find((m) => m.kind === 'embed');
  const selected = chat.find((m) => m.id === ai.gemmaModel);

  const download = useMutation({
    mutationFn: (model: string) => post('/ai/gemma/download', { model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.aiStatus }),
    onError: (err) => toast.error('Couldn’t start the download', { description: errorMessage(err) }),
  });
  const remove = useMutation({
    mutationFn: (model: string) => del(`/ai/gemma/models/${model}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.aiStatus }),
    onError: (err) => toast.error('Couldn’t delete the model', { description: errorMessage(err) }),
  });

  if (!g) return null;
  if (!g.runtimeInstalled.chat) {
    return (
      <div className="border-t border-separator px-4 py-4">
        <Callout tone="warning" title="Gemma runtime isn’t installed">
          The optional <span className="font-medium text-fg">{g.backend === 'onnx' ? '@huggingface/transformers' : 'node-llama-cpp'}</span> package failed to install on this server. Redeploy, or check the build log for install errors.
        </Callout>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 border-t border-separator px-4 py-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5" htmlFor={modelId}>
          <span className="text-[0.8125rem] font-medium text-fg">Model</span>
          <Select id={modelId} value={ai.gemmaModel} onChange={(e) => saveAI({ gemmaModel: e.target.value as UserSettings['ai']['gemmaModel'] })}>
            {chat.map((m) => (
              <option key={m.id} value={m.id} disabled={!m.fits}>
                {m.label} — {mb(m.sizeMB)}
                {m.unavailable ? ' (not available on this server)' : m.fits ? '' : ' (needs more memory)'}
              </option>
            ))}
          </Select>
          <span className="text-[0.8125rem] text-fg-2">
            This server can use {mb(g.totalMemoryMB)} of memory{g.memoryAssumed ? ' (assumed for this hosting plan — set AURAMAIL_MEMORY_MB to change it)' : ''}. Runs on{' '}
            {g.backend === 'onnx' ? 'ONNX Runtime' : 'llama.cpp'}.
          </span>
        </label>
        <div className="flex flex-col gap-1.5">
          <span className="text-[0.8125rem] font-medium text-fg">Status</span>
          <span className="text-[0.8125rem] text-fg-2">
            {g.running ? `Loaded: ${g.loaded.join(', ') || 'starting'}` : 'Not loaded — starts on first use, unloads after 10 idle minutes.'}
            {g.cooldownMinutes ? ` Paused ${g.cooldownMinutes} min after a crash.` : ''}
          </span>
          {g.lastError && <span className="text-[0.8125rem] text-danger">{g.lastError}</span>}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {[selected, embed].filter((m): m is GemmaModelInfo => !!m).map((m) => (
          <ModelRow key={m.id} m={m} isAdmin={isAdmin} onDownload={() => download.mutate(m.id)} onDelete={() => remove.mutate(m.id)} busy={download.isPending || remove.isPending} />
        ))}
      </div>
      {!isAdmin && !(selected?.installed && embed?.installed) && <p className="text-[0.8125rem] text-fg-2">Ask your administrator to download the models.</p>}
    </div>
  );
}

function ModelRow({ m, isAdmin, onDownload, onDelete, busy }: { m: GemmaModelInfo; isAdmin: boolean; onDownload: () => void; onDelete: () => void; busy: boolean }) {
  const d = m.download;
  const downloading = d && (d.state === 'downloading' || d.state === 'verifying');
  const pct = d && d.total ? Math.min(100, Math.round((d.received / d.total) * 100)) : 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-separator bg-fill px-3 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-sm font-medium text-fg">
          {m.label}
          {m.installed ? <Badge tone="success">Downloaded</Badge> : downloading ? <Badge tone="blue">{pct}%</Badge> : <Badge tone="neutral">Not downloaded</Badge>}
        </div>
        <div className="mt-0.5 text-[0.8125rem] text-fg-2">
          {m.kind === 'chat' ? 'Writes drafts, summaries and answers' : 'Understands meaning — finds your similar past emails'} · {mb(m.sizeMB)} download · ~{mb(m.ramMB)} memory
        </div>
        {downloading && (
          <div className="mt-2 h-1.5 w-56 max-w-full overflow-hidden rounded-full bg-fill-active" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${m.label} download`}>
            <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
        )}
        {d?.state === 'error' && <div className="mt-1 text-[0.8125rem] text-danger">{d.error}</div>}
      </div>
      {isAdmin &&
        (m.installed ? (
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={onDelete} disabled={busy}>
            Delete
          </Button>
        ) : (
          <Button size="sm" variant="primary" icon={<Download className="size-3.5" />} onClick={onDownload} disabled={busy || downloading || !m.fits}>
            {d?.state === 'error' ? 'Retry' : 'Download'}
          </Button>
        ))}
    </div>
  );
}

/* ───────────── AuraAI memory ───────────── */

interface AuraResponse {
  notes: AuraNote[];
  lessons: AuraLesson[];
  stats: AuraStats;
}

export function AuraSection({ ai, status, save }: { ai: UserSettings['ai']; status?: AIStatus; save: (p: { ai: Partial<UserSettings['ai']> }) => void }) {
  const qc = useQueryClient();
  const aura = useQuery({ queryKey: auraKey, queryFn: () => get<AuraResponse>('/ai/aura'), staleTime: 15_000 });
  const accounts = useAccounts();
  const [note, setNote] = useState('');
  const [noteAccount, setNoteAccount] = useState('');
  const [showLessons, setShowLessons] = useState(false);
  const noteId = useId();
  const embedReady = status?.gemma.models.find((m) => m.kind === 'embed')?.installed;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: auraKey });
    qc.invalidateQueries({ queryKey: qk.aiStatus });
  };

  const addNote = useMutation({
    mutationFn: () => post<AuraNote>('/ai/aura/notes', { text: note.trim(), accountId: noteAccount || null }),
    onSuccess: () => {
      setNote('');
      refresh();
    },
    onError: (err) => toast.error('Couldn’t save the note', { description: errorMessage(err) }),
  });
  const removeItem = useMutation({
    mutationFn: ({ kind, id }: { kind: 'notes' | 'lessons'; id: string }) => del(`/ai/aura/${kind}/${id}`),
    onSuccess: refresh,
    onError: (err) => toast.error('Couldn’t delete it', { description: errorMessage(err) }),
  });
  const forget = useMutation({
    mutationFn: () => post('/ai/aura/forget', { what: 'lessons' }),
    onSuccess: () => {
      toast.success('AuraAI forgot its lessons');
      refresh();
    },
    onError: (err) => toast.error('Couldn’t clear lessons', { description: errorMessage(err) }),
  });

  const stats = aura.data?.stats ?? status?.aura;
  const accountName = (id: string | null) => (id ? (accounts.data?.find((a) => a.id === id)?.email ?? 'one account') : 'All accounts');

  return (
    <SettingsGroup
      title="AuraAI"
      description="Your private assistant’s memory. It learns from mail you’ve sent and from the AI drafts you edit and send, and keeps everything encrypted on this server."
    >
      <SettingsCard>
        <ToggleRow
          icon={<Search className="size-[18px] text-fg-2" />}
          label="Match past emails by meaning"
          description={
            embedReady
              ? `Uses EmbeddingGemma to find your replies to similar emails, even when the wording differs.${stats ? ` ${stats.embeddedReplies} of ${stats.replies} past replies understood.` : ''}`
              : 'Download EmbeddingGemma under the Gemma engine above to turn this on. Until then AuraAI matches by keywords.'
          }
          checked={ai.semanticMemory}
          onChange={(v) => save({ ai: { semanticMemory: v } })}
        />
        <ToggleRow
          icon={<Brain className="size-[18px] text-fg-2" />}
          label="Use AuraAI memory"
          description="Bring your notes and how you usually write to each sender into drafts, suggestions and Ask AI."
          checked={ai.auraMemory}
          onChange={(v) => save({ ai: { auraMemory: v } })}
        />
        <ToggleRow
          icon={<GraduationCap className="size-[18px] text-fg-2" />}
          label="Learn from AI drafts I send"
          description="When you send a Gemma draft (edited or not), AuraAI keeps what you sent and reuses it for similar mail — even when no model is loaded."
          checked={ai.auraLessons}
          onChange={(v) => save({ ai: { auraLessons: v } })}
        />
      </SettingsCard>

      <SettingsCard>
        <SettingRow
          icon={<StickyNote className="size-[18px] text-fg-2" />}
          label="Things AuraAI should remember"
          description="Facts it can use when writing for you — e.g. your office address, working hours, or how to sign work mail."
          stacked
        >
          <form
            className="mt-3 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (note.trim()) addNote.mutate();
            }}
          >
            <label htmlFor={noteId} className="sr-only">
              New note
            </label>
            <Input id={noteId} className="flex-1" value={note} maxLength={500} placeholder="I’m out of office on Fridays" onChange={(e) => setNote(e.target.value)} />
            {(accounts.data?.length ?? 0) > 1 && (
              <Select className="sm:w-48" value={noteAccount} onChange={(e) => setNoteAccount(e.target.value)} aria-label="Applies to">
                <option value="">All accounts</option>
                {accounts.data!.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.email}
                  </option>
                ))}
              </Select>
            )}
            <Button type="submit" variant="primary" icon={<Plus className="size-3.5" />} loading={addNote.isPending} disabled={!note.trim()}>
              Remember
            </Button>
          </form>
          {aura.data?.notes.length ? (
            <ul className="mt-3 flex flex-col gap-1.5">
              {aura.data.notes.map((n) => (
                <li key={n.id} className="flex items-start justify-between gap-3 rounded-[10px] bg-fill-active/50 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm text-fg">{n.text}</div>
                    <div className="text-[0.75rem] text-fg-2">{accountName(n.accountId)}</div>
                  </div>
                  <IconButton label="Forget this note" size="sm" onClick={() => removeItem.mutate({ kind: 'notes', id: n.id })}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}
        </SettingRow>

        <SettingRow
          icon={<GraduationCap className="size-[18px] text-fg-2" />}
          label="Lessons learned"
          description={
            stats?.lessons
              ? `${stats.lessons} AI draft${stats.lessons === 1 ? '' : 's'} you sent. AuraAI reuses them for similar emails.`
              : 'None yet — send a Gemma draft and AuraAI learns from what you sent.'
          }
          control={
            stats?.lessons ? (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setShowLessons((v) => !v)}>
                  {showLessons ? 'Hide' : 'Show'}
                </Button>
                <Button size="sm" icon={<Trash2 className="size-3.5" />} loading={forget.isPending} onClick={() => forget.mutate()}>
                  Forget all
                </Button>
              </div>
            ) : undefined
          }
        >
          {showLessons && aura.data?.lessons.length ? (
            <ul className="mt-3 flex flex-col gap-1.5">
              {aura.data.lessons.map((l) => (
                <li key={l.id} className="flex items-start justify-between gap-3 rounded-[10px] bg-fill-active/50 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-fg">
                      {l.subject || '(no subject)'} {l.from ? <span className="font-normal text-fg-2">— {l.from}</span> : null}
                    </div>
                    <div className="line-clamp-2 text-[0.8125rem] text-fg-2">{l.text}</div>
                    <div className="text-[0.75rem] text-fg-2">
                      {accountName(l.accountId)} · taught by {l.model.replace(/^gemma:/, '')}
                    </div>
                  </div>
                  <IconButton label="Forget this lesson" size="sm" onClick={() => removeItem.mutate({ kind: 'lessons', id: l.id })}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}
        </SettingRow>
      </SettingsCard>
    </SettingsGroup>
  );
}
