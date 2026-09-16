import { useId } from 'react';
import { ImageOff, MessagesSquare, Tag } from 'lucide-react';
import type { UserSettings } from '@shared/types';
import { cn } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { LoadError, OptionCard, RangeControl, Reveal, RowsSkeleton, SectionPage, SettingRow, SettingsCard, SettingsGroup, ToggleRow } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';

export function ReadingSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const delayId = useId();
  if (!settings) return <SectionPage id="reading">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const r = settings.reading;
  const bodyTheme = settings.appearance.emailBodyTheme;

  return (
    <SectionPage id="reading">
      <SettingsGroup title="Opening messages">
        <SettingsCard>
          <ToggleRow
            label="Mark as read when opened"
            description={r.markAsReadOnOpen ? 'Messages are marked as read after you open them.' : 'Off — opening an email leaves it unread until you mark it yourself.'}
            checked={r.markAsReadOnOpen}
            onChange={(v) => save({ reading: { markAsReadOnOpen: v } })}
          />
          <Reveal show={r.markAsReadOnOpen}>
            <SettingRow
              label="Wait before marking as read"
              htmlFor={delayId}
              description={r.markAsReadDelaySeconds === 0 ? 'Immediately when the message opens.' : `Only if the message stays open for ${r.markAsReadDelaySeconds} second${r.markAsReadDelaySeconds === 1 ? '' : 's'}.`}
              control={
                <RangeControl
                  id={delayId}
                  value={r.markAsReadDelaySeconds}
                  min={0}
                  max={30}
                  onCommit={(v) => save({ reading: { markAsReadDelaySeconds: v } })}
                  format={(v) => (v === 0 ? 'Now' : `${v}s`)}
                />
              }
            />
          </Reveal>
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Conversations">
        <SettingsCard>
          <ToggleRow
            icon={<MessagesSquare className="size-[18px] text-fg-2" />}
            label="Group messages into conversations"
            description="Replies — including the ones you sent — appear together in one thread."
            checked={r.conversationView}
            onChange={(v) => save({ reading: { conversationView: v } })}
          />
          <ToggleRow
            icon={<Tag className="size-[18px] text-fg-2" />}
            label="Show follow-up tags"
            description="Label messages that continue an existing conversation."
            checked={r.showFollowUpTags}
            onChange={(v) => save({ reading: { showFollowUpTags: v } })}
          />
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Privacy">
        <SettingsCard>
          <ToggleRow
            icon={<ImageOff className="size-[18px] text-fg-2" />}
            label="Block remote images"
            description="Stops senders from tracking when you open their email. You can still load images per message."
            checked={r.blockRemoteImages}
            onChange={(v) => save({ reading: { blockRemoteImages: v } })}
          />
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Message body" description="How the content of an email is displayed, especially in dark mode.">
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Email body theme">
          <BodyThemeOption value="paper" current={bodyTheme} onSelect={() => save({ appearance: { emailBodyTheme: 'paper' } })} />
          <BodyThemeOption value="adaptive" current={bodyTheme} onSelect={() => save({ appearance: { emailBodyTheme: 'adaptive' } })} />
        </div>
      </SettingsGroup>
    </SectionPage>
  );
}

function BodyThemeOption({ value, current, onSelect }: { value: UserSettings['appearance']['emailBodyTheme']; current: string; onSelect: () => void }) {
  const paper = value === 'paper';
  return (
    <OptionCard
      selected={current === value}
      onSelect={onSelect}
      title={paper ? 'Paper' : 'Adaptive'}
      badge={paper ? <span className="text-xs font-medium text-fg-3">Recommended</span> : undefined}
      description={paper ? 'Always a white sheet with dark text — every email stays readable.' : 'Re-colors emails to match dark mode. Some designs may look off.'}
    >
      <div className="px-4 pb-4">
        <div className="flex h-[88px] overflow-hidden rounded-[10px] border border-separator bg-[#15171e]">
          <div className="w-1/3 space-y-1.5 border-r border-white/10 p-2.5">
            <div className="h-1.5 w-4/5 rounded-full bg-white/35" />
            <div className="h-1.5 w-3/5 rounded-full bg-white/20" />
            <div className="h-1.5 w-4/6 rounded-full bg-white/20" />
          </div>
          <div className="flex-1 p-2">
            <div className={cn('h-full space-y-1.5 rounded-md p-2.5', paper ? 'bg-white' : 'bg-[#20232c]')}>
              <div className={cn('h-2 w-2/3 rounded-full', paper ? 'bg-[#111318]' : 'bg-[#f1f3f6]')} />
              <div className={cn('h-1.5 w-full rounded-full', paper ? 'bg-[#4b5160]' : 'bg-[#aab1bd]')} />
              <div className={cn('h-1.5 w-5/6 rounded-full', paper ? 'bg-[#4b5160]' : 'bg-[#aab1bd]')} />
              <div className="h-1.5 w-1/3 rounded-full bg-[var(--accent)]" />
            </div>
          </div>
        </div>
      </div>
    </OptionCard>
  );
}
