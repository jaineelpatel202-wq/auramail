import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpenText, Cpu, DatabaseZap, Gem, Lightbulb, Paperclip, PenLine, RefreshCw, Server, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { UserSettings } from '@shared/types';
import { Badge, Button, Field, IconButton, Select, Spinner } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { useCurrentUser } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { useAIStatus } from '../data';
import { AutosaveInput, Callout, CopyField, LoadError, OptionCard, PasswordInput, RowsSkeleton, SectionPage, SettingRow, SettingsCard, SettingsGroup, ToggleRow } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';
import { VoiceCard } from '../components/VoiceCard';
import { AuraSection, GemmaPanel } from './AuraAI';

type Provider = UserSettings['ai']['provider'];

const PROVIDER_LABEL: Record<Provider, string> = { local: 'Built-in', gemma: 'Gemma (on this server)', ollama: 'Ollama', openai_compatible: 'Local OpenAI-compatible server' };

export function AISection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const isAdmin = useCurrentUser()?.role === 'admin';
  const urlHint = isAdmin ? undefined : 'Set by your administrator';
  const status = useAIStatus();
  const qc = useQueryClient();
  const [clearing, setClearing] = useState(false);
  const toneId = useId();
  const ids = { ollamaUrl: useId(), ollamaModel: useId(), compUrl: useId(), compModel: useId(), compKey: useId() };

  if (!settings) return <SectionPage id="ai">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const ai = settings.ai;

  const saveAI = (patch: Partial<UserSettings['ai']>) => {
    save({ ai: patch });
    setTimeout(() => qc.invalidateQueries({ queryKey: qk.aiStatus }), 600);
  };

  const clearCache = async () => {
    setClearing(true);
    try {
      const res = await post<{ ok: boolean; removed: number }>('/ai/cache/clear');
      toast.success('AI cache cleared', { description: `${res.removed} cached response${res.removed === 1 ? '' : 's'} removed.` });
      qc.invalidateQueries({ queryKey: qk.aiStatus });
    } catch (err) {
      toast.error('Couldn’t clear the AI cache', { description: errorMessage(err) });
    } finally {
      setClearing(false);
    }
  };

  const st = status.data;
  const models = st?.models ?? [];
  const ollamaModels = st && st.provider !== 'openai_compatible' ? models : [];

  return (
    <SectionPage id="ai">
      <Callout tone="success" title="Private by design">
        AuraMail never sends your email to a cloud AI. Everything runs on this server — with the built-in engine, Google’s open Gemma model running right here, or a model you host yourself with Ollama or LM Studio.
      </Callout>

      <SettingsCard>
        <SettingRow
          icon={
            <span className={cn('flex size-9 items-center justify-center rounded-full', st?.available ? 'bg-accent-soft text-accent-text' : 'bg-fill-active text-fg-2')}>
              <Cpu className="size-[18px]" />
            </span>
          }
          label={
            <span className="inline-flex flex-wrap items-center gap-2">
              {st ? PROVIDER_LABEL[st.provider] : PROVIDER_LABEL[ai.provider]}
              {status.isLoading ? null : status.error ? (
                <Badge tone="danger">Status unavailable</Badge>
              ) : st?.available ? (
                <Badge tone="success">Ready</Badge>
              ) : (
                <Badge tone="warning">Not reachable</Badge>
              )}
            </span>
          }
          description={
            status.isLoading ? (
              'Checking your AI engine…'
            ) : status.error ? (
              errorMessage(status.error)
            ) : (
              <>
                {st?.model ? (
                  <>
                    Model <span className="font-medium text-fg">{st.model}</span>
                  </>
                ) : (
                  'No model selected'
                )}
                {st?.note ? ` · ${st.note}` : ''}
              </>
            )
          }
          control={
            <IconButton label="Check again" size="sm" onClick={() => status.refetch()} disabled={status.isFetching}>
              {status.isFetching ? <Spinner size={16} /> : <RefreshCw />}
            </IconButton>
          }
        />
      </SettingsCard>

      <SettingsGroup title="Engine" description="Pick where AI features run. You can switch at any time.">
        <div className="flex flex-col gap-3" role="radiogroup" aria-label="AI engine">
          <OptionCard
            selected={ai.provider === 'local'}
            onSelect={() => saveAI({ provider: 'local' })}
            icon={<ProviderIcon icon={Sparkles} />}
            title="Built-in"
            badge={<Badge tone="success">Always available</Badge>}
            description="Fast, lightweight on-server engine for suggestions, summaries and writing checks. No setup needed."
          />

          <OptionCard
            selected={ai.provider === 'gemma'}
            onSelect={() => saveAI({ provider: 'gemma' })}
            icon={<ProviderIcon icon={Gem} />}
            title="Gemma — private, on this server"
            badge={
              st?.gemma.models.find((m) => m.id === ai.gemmaModel)?.installed ? <Badge tone="success">Downloaded</Badge> : <Badge tone="neutral">Needs download</Badge>
            }
            description="Google’s open Gemma model runs inside AuraMail itself — no API, no account, nothing sent to Google. Best for drafts in your voice."
          >
            {ai.provider === 'gemma' && <GemmaPanel ai={ai} status={st} isAdmin={isAdmin} saveAI={saveAI} />}
          </OptionCard>

          <OptionCard
            selected={ai.provider === 'ollama'}
            onSelect={() => saveAI({ provider: 'ollama' })}
            icon={<ProviderIcon icon={Server} />}
            title="Ollama"
            badge={st?.ollamaDetected ? <Badge tone="success">Detected</Badge> : <Badge tone="neutral">Not detected</Badge>}
            description="Run open models like Llama on this machine for higher-quality drafts."
          >
            {ai.provider === 'ollama' && (
              <div className="grid gap-4 border-t border-separator px-4 py-4 sm:grid-cols-2">
                <Field label="Server URL" htmlFor={ids.ollamaUrl} hint={urlHint}>
                  <AutosaveInput id={ids.ollamaUrl} value={ai.ollamaUrl} placeholder="http://127.0.0.1:11434" onSave={(v) => saveAI({ ollamaUrl: v.trim() })} spellCheck={false} disabled={!isAdmin} />
                </Field>
                <Field label="Model" htmlFor={ids.ollamaModel} hint={ollamaModels.length ? `${ollamaModels.length} model${ollamaModels.length === 1 ? '' : 's'} installed` : 'Type a model name, or pull one first'}>
                  {ollamaModels.length ? (
                    <Select id={ids.ollamaModel} value={ai.ollamaModel} onChange={(e) => saveAI({ ollamaModel: e.target.value })}>
                      {!ollamaModels.includes(ai.ollamaModel) && ai.ollamaModel && <option value={ai.ollamaModel}>{ai.ollamaModel} (not installed)</option>}
                      {ollamaModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <AutosaveInput id={ids.ollamaModel} value={ai.ollamaModel} placeholder="llama3.2:3b" onSave={(v) => saveAI({ ollamaModel: v.trim() })} spellCheck={false} />
                  )}
                </Field>
                {!st?.ollamaDetected && (
                  <div className="flex flex-col gap-2 sm:col-span-2">
                    <p className="text-[0.8125rem] text-fg-2">
                      Install Ollama from <span className="font-medium text-fg">ollama.com</span>, then download a small, capable model:
                    </p>
                    <CopyField value="ollama pull llama3.2:3b" />
                  </div>
                )}
              </div>
            )}
          </OptionCard>

          <OptionCard
            selected={ai.provider === 'openai_compatible'}
            onSelect={() => saveAI({ provider: 'openai_compatible' })}
            icon={<ProviderIcon icon={DatabaseZap} />}
            title="Local OpenAI-compatible server"
            description="LM Studio, llama.cpp, vLLM or LocalAI running on your own hardware."
          >
            {ai.provider === 'openai_compatible' && (
              <div className="grid gap-4 border-t border-separator px-4 py-4 sm:grid-cols-2">
                <Field label="Base URL" htmlFor={ids.compUrl} hint={urlHint ?? 'Must point to a server you control.'} className="sm:col-span-2">
                  <AutosaveInput id={ids.compUrl} value={ai.compatibleUrl} placeholder="http://127.0.0.1:1234/v1" onSave={(v) => saveAI({ compatibleUrl: v.trim() })} spellCheck={false} disabled={!isAdmin} />
                </Field>
                <Field label="Model" htmlFor={ids.compModel}>
                  {models.length && st?.provider === 'openai_compatible' ? (
                    <Select id={ids.compModel} value={ai.compatibleModel} onChange={(e) => saveAI({ compatibleModel: e.target.value })}>
                      <option value="">Choose a model…</option>
                      {models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <AutosaveInput id={ids.compModel} value={ai.compatibleModel} placeholder="e.g. qwen2.5-7b-instruct" onSave={(v) => saveAI({ compatibleModel: v.trim() })} spellCheck={false} />
                  )}
                </Field>
                <Field label="API key" htmlFor={ids.compKey} hint="Optional — only if your server requires one.">
                  <ApiKeyInput id={ids.compKey} value={ai.compatibleApiKey} onSave={(v) => saveAI({ compatibleApiKey: v })} />
                </Field>
              </div>
            )}
          </OptionCard>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Writing">
        <SettingsCard>
          <SettingRow
            label="Default tone"
            htmlFor={toneId}
            description="Used for AI drafts unless you pick another tone in the composer."
            control={
              <Select id={toneId} className="w-44" value={ai.tone} onChange={(e) => save({ ai: { tone: e.target.value as UserSettings['ai']['tone'] } })}>
                <option value="professional">Professional</option>
                <option value="friendly">Friendly</option>
                <option value="concise">Concise</option>
                <option value="formal">Formal</option>
              </Select>
            }
          />
          <ToggleRow icon={<BookOpenText className="size-[18px] text-fg-2" />} label="Learn from my sent mail" description="Match your own phrasing and reuse replies you’ve written before." checked={ai.learnFromSent} onChange={(v) => save({ ai: { learnFromSent: v } })} />
          <ToggleRow icon={<Lightbulb className="size-[18px] text-fg-2" />} label="Smart reply suggestions" description="Offer quick replies under messages you read." checked={ai.smartSuggestions} onChange={(v) => save({ ai: { smartSuggestions: v } })} />
          <ToggleRow icon={<PenLine className="size-[18px] text-fg-2" />} label="Writing assistant" description="Spelling, grammar and clarity hints while you compose." checked={ai.writingAssist} onChange={(v) => save({ ai: { writingAssist: v } })} />
          <ToggleRow icon={<Paperclip className="size-[18px] text-fg-2" />} label="Read attachments for context" description="Let drafts and summaries use the text of PDFs, documents and spreadsheets." checked={ai.includeAttachments} onChange={(v) => save({ ai: { includeAttachments: v } })} />
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Your voice" description="What AuraAI has worked out from the mail you’ve sent.">
        <SettingsCard>
          <VoiceCard />
        </SettingsCard>
      </SettingsGroup>

      <AuraSection ai={ai} status={st} save={save} />

      <SettingsGroup title="Performance">
        <SettingsCard>
          <ToggleRow icon={<ShieldCheck className="size-[18px] text-fg-2" />} label="Cache AI responses" description="Reuse answers for identical requests — faster, and saves tokens on local models. Stored encrypted." checked={ai.cacheResponses} onChange={(v) => save({ ai: { cacheResponses: v } })} />
          <SettingRow
            label="Cached responses"
            description={st ? `${st.cacheEntries.toLocaleString()} entr${st.cacheEntries === 1 ? 'y' : 'ies'} stored` : 'Counting…'}
            control={
              <Button size="sm" icon={<Trash2 className="size-3.5" />} loading={clearing} disabled={!st?.cacheEntries} onClick={clearCache}>
                Clear AI cache
              </Button>
            }
          />
        </SettingsCard>
      </SettingsGroup>
    </SectionPage>
  );
}

function ProviderIcon({ icon: Icon }: { icon: typeof Sparkles }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent-soft text-accent-text">
      <Icon className="size-[18px]" />
    </span>
  );
}

function ApiKeyInput({ id, value, onSave }: { id: string; value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <PasswordInput
      id={id}
      value={draft}
      placeholder="sk-local-…"
      autoComplete="off"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}
