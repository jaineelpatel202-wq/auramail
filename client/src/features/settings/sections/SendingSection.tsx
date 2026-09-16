import { useId, useState } from 'react';
import { Lock, Reply, ReplyAll, Undo2 } from 'lucide-react';
import { Input, SegmentedControl, Select } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import type { SectionProps } from '../SettingsWindow';
import { LoadError, Reveal, RowsSkeleton, SectionPage, SettingRow, SettingsCard, SettingsGroup, ToggleRow } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';

const PRESETS = [0, 5, 10, 20, 30] as const;

export function SendingSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const { data: accounts = [] } = useAccounts();
  const accountId = useId();
  const customId = useId();
  const [customOpen, setCustomOpen] = useState(false);

  if (!settings) return <SectionPage id="sending">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const s = settings.sending;
  const isPreset = (PRESETS as readonly number[]).includes(s.undoSendSeconds);
  const showCustom = customOpen || !isPreset;
  const segment = showCustom ? 'custom' : String(s.undoSendSeconds);

  return (
    <SectionPage id="sending">
      <SettingsGroup title="Undo send" description="Outgoing email waits in your outbox for a moment so you can take it back.">
        <SettingsCard>
          <SettingRow
            icon={<Undo2 className="size-[18px] text-fg-2" />}
            label="Hold outgoing mail for"
            description={s.undoSendSeconds === 0 ? 'Off — messages are sent immediately.' : `You have ${s.undoSendSeconds} seconds to press Undo after sending.`}
            control={
              <SegmentedControl
                value={segment}
                onChange={(v) => {
                  if (v === 'custom') {
                    setCustomOpen(true);
                    return;
                  }
                  setCustomOpen(false);
                  save({ sending: { undoSendSeconds: Number(v) } });
                }}
                options={[...PRESETS.map((n) => ({ value: String(n), label: n === 0 ? 'Off' : `${n}s` })), { value: 'custom', label: 'Custom' }]}
              />
            }
          />
          <Reveal show={showCustom}>
            <SettingRow
              label="Custom delay"
              htmlFor={customId}
              description="Between 0 and 120 seconds."
              control={
                <div className="flex items-center gap-2">
                  <Input
                    id={customId}
                    type="number"
                    min={0}
                    max={120}
                    defaultValue={s.undoSendSeconds}
                    key={s.undoSendSeconds}
                    className="w-20 text-right tabular-nums"
                    onBlur={(e) => {
                      const n = Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0)));
                      if (n !== s.undoSendSeconds) save({ sending: { undoSendSeconds: n } });
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                  <span className="text-[0.8125rem] text-fg-2">seconds</span>
                </div>
              }
            />
          </Reveal>
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Composing">
        <SettingsCard>
          <SettingRow
            label="Default sending account"
            htmlFor={accountId}
            description="Used for new messages. Replies always come from the account that received the email."
            control={
              <Select id={accountId} className="w-64" value={s.defaultAccountId ?? ''} onChange={(e) => save({ sending: { defaultAccountId: e.target.value || null } })}>
                <option value="">Current mailbox’s account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName ? `${a.displayName} — ${a.email}` : a.email}
                  </option>
                ))}
              </Select>
            }
          />
          <SettingRow
            label="Default reply action"
            description="The main reply button in the reading pane."
            control={
              <SegmentedControl
                value={s.defaultReply}
                onChange={(v) => save({ sending: { defaultReply: v } })}
                options={[
                  { value: 'reply', label: 'Reply', icon: <Reply /> },
                  { value: 'replyAll', label: 'Reply all', icon: <ReplyAll /> },
                ]}
              />
            }
          />
          <ToggleRow
            icon={<Lock className="size-[18px] text-fg-2" />}
            label="Encrypt by default"
            description="Encrypt with OpenPGP whenever every recipient has a public key. Set up keys under Encryption."
            checked={s.encryptByDefault}
            onChange={(v) => save({ sending: { encryptByDefault: v } })}
          />
        </SettingsCard>
      </SettingsGroup>
    </SectionPage>
  );
}
