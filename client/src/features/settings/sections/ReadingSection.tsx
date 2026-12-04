import { useId } from 'react';
import { ImageOff, MessagesSquare, Tag } from 'lucide-react';
import type { UserSettings } from '@shared/types';
import { SegmentedControl } from '@/components/ui';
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
      <SettingsGroup title="Open emails" description="Where an email appears when you click it in the list.">
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Open emails">
          <OpenModeOption value="split" current={r.openMode} onSelect={() => save({ reading: { openMode: 'split' } })} />
          <OpenModeOption value="fullscreen" current={r.openMode} onSelect={() => save({ reading: { openMode: 'fullscreen' } })} />
        </div>
      </SettingsGroup>

      <SettingsGroup title="Reading pane" description="In split view, where the open email sits.">
        <SettingsCard>
          <SettingRow
            label="Show the reading pane"
            control={
              <SegmentedControl
                value={r.readingPane ?? 'right'}
                onChange={(v) => save({ reading: { readingPane: v } })}
                options={[
                  { value: 'right', label: 'On the right' },
                  { value: 'bottom', label: 'At the bottom' },
                  { value: 'off', label: 'Off' },
                ]}
              />
            }
          />
          <ToggleRow
            label="Focused inbox"
            description="Split the inbox into Focused (people and work) and Other (newsletters, social and updates)."
            checked={!!r.focusedInbox}
            onChange={(v) => save({ reading: { focusedInbox: v } })}
          />
        </SettingsCard>
      </SettingsGroup>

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
          <SettingRow
            label="Message order"
            description={
              (r.threadOrder ?? 'newest') === 'newest'
                ? 'The latest reply sits at the top of the thread, so you see it the moment you open it.'
                : 'The conversation reads from the beginning, with the latest reply at the bottom.'
            }
            control={
              <SegmentedControl
                value={r.threadOrder ?? 'newest'}
                onChange={(v) => save({ reading: { threadOrder: v } })}
                options={[
                  { value: 'newest', label: 'Latest first' },
                  { value: 'oldest', label: 'Oldest first' },
                ]}
              />
            }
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

function OpenModeOption({ value, current, onSelect }: { value: UserSettings['reading']['openMode']; current: string; onSelect: () => void }) {
  const split = value === 'split';
  const bar = 'h-1.5 rounded-full bg-fg-3/35';
  return (
    <OptionCard
      selected={current === value}
      onSelect={onSelect}
      title={split ? 'Beside the list' : 'Full screen'}
      description={split ? 'The email opens in a reading pane next to your message list.' : 'The email takes the whole mail area. Back or Esc returns to the list; a side panel lists every email in the conversation.'}
    >
      <div className="px-4 pb-4" aria-hidden>
        <div className="flex h-[88px] gap-1.5 overflow-hidden rounded-[10px] border border-separator bg-fill p-1.5">
          <div className="w-5 rounded-md bg-fill-active" />
          {split && (
            <div className="w-1/3 space-y-1.5 rounded-md bg-glass-strong p-2">
              <div className={cn(bar, 'w-4/5')} />
              <div className={cn(bar, 'w-3/5')} />
              <div className={cn(bar, 'w-4/6')} />
              <div className={cn(bar, 'w-3/5')} />
            </div>
          )}
          <div className="flex flex-1 gap-1.5">
            <div className="flex-1 space-y-1.5 rounded-md bg-paper p-2.5">
              <div className="h-2 w-2/3 rounded-full bg-[#111318]/70" />
              <div className="h-1.5 w-full rounded-full bg-[#4b5160]/40" />
              <div className="h-1.5 w-5/6 rounded-full bg-[#4b5160]/40" />
              <div className="h-1.5 w-1/3 rounded-full bg-[var(--accent)]" />
            </div>
            {!split && (
              <div className="w-1/4 space-y-1.5 rounded-md bg-glass-strong p-1.5">
                <div className={cn(bar, 'w-full')} />
                <div className={cn(bar, 'w-4/5')} />
                <div className={cn(bar, 'w-full')} />
              </div>
            )}
          </div>
        </div>
      </div>
    </OptionCard>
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
