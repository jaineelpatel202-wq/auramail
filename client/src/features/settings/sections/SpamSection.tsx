import { FolderInput, GraduationCap } from 'lucide-react';
import type { UserSettings } from '@shared/types';
import type { SectionProps } from '../SettingsWindow';
import { Callout, LoadError, OptionCard, RowsSkeleton, SectionPage, SettingsCard, SettingsGroup, ToggleRow } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';

const LEVELS: { value: UserSettings['spam']['sensitivity']; title: string; description: string }[] = [
  { value: 'low', title: 'Low', description: 'Only catches obvious spam. Nothing legitimate gets lost, but some junk may slip through.' },
  { value: 'medium', title: 'Balanced', description: 'The best trade-off for most inboxes.' },
  { value: 'high', title: 'Aggressive', description: 'Catches more junk. Check the Junk folder now and then for false positives.' },
];

export function SpamSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  if (!settings) return <SectionPage id="spam">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const s = settings.spam;

  return (
    <SectionPage id="spam">
      <SettingsCard>
        <ToggleRow
          label="Spam protection"
          description="Every incoming message is scored on this server by a classifier plus sender and content heuristics."
          checked={s.enabled}
          onChange={(v) => save({ spam: { enabled: v } })}
        />
        <ToggleRow
          icon={<FolderInput className="size-[18px] text-fg-2" />}
          label="Move spam to Junk automatically"
          description="When off, suspected spam stays in the inbox with a warning label."
          checked={s.moveToJunk}
          disabled={!s.enabled}
          onChange={(v) => save({ spam: { moveToJunk: v } })}
        />
      </SettingsCard>

      <SettingsGroup title="Sensitivity">
        <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Spam sensitivity">
          {LEVELS.map((l) => (
            <OptionCard
              key={l.value}
              selected={s.sensitivity === l.value}
              disabled={!s.enabled}
              onSelect={() => save({ spam: { sensitivity: l.value } })}
              title={l.title}
              badge={l.value === 'medium' ? <span className="text-xs font-medium text-fg-3">Recommended</span> : undefined}
              description={l.description}
            />
          ))}
        </div>
      </SettingsGroup>

      <Callout icon={<GraduationCap />} title="It learns from you">
        Use <span className="font-semibold text-fg">Mark as spam</span> and <span className="font-semibold text-fg">Not spam</span> on messages — the classifier retrains on your
        choices, privately and per user.
      </Callout>
    </SectionPage>
  );
}
