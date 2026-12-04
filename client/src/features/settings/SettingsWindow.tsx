import { useEffect, useRef, useState, type ComponentType } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ChevronLeft, X } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { useCurrentUser, useSettings } from '@/lib/hooks';
import { useSettingsModal, type SettingsSection } from '@/lib/stores';
import { cn } from '@/lib/utils';
import { SECTIONS } from './meta';
import { SettingsNav } from './SettingsNav';
import { SaveIndicator } from './components/kit';
import { ProfileSection } from './sections/ProfileSection';
import { AccountsSection } from './sections/AccountsSection';
import { SignaturesSection } from './sections/SignaturesSection';
import { FiltersSection } from './sections/FiltersSection';
import { ReadingSection } from './sections/ReadingSection';
import { SendingSection } from './sections/SendingSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { NotificationsSection } from './sections/NotificationsSection';
import { AISection } from './sections/AISection';
import { SpamSection } from './sections/SpamSection';
import { IntegrationsSection } from './sections/IntegrationsSection';
import { SecuritySection } from './sections/SecuritySection';
import { UsersSection } from './sections/UsersSection';
import { DataSection } from './sections/DataSection';
import { AutoReplySection, BlockedSendersSection, ContactGroupsSection, QuickStepsSection, TemplatesSection } from './sections/OrganizeSections';

export interface SectionProps {
  params: Record<string, string>;
}

const COMPONENTS: Record<SettingsSection, ComponentType<SectionProps>> = {
  profile: ProfileSection,
  accounts: AccountsSection,
  signatures: SignaturesSection,
  filters: FiltersSection,
  reading: ReadingSection,
  sending: SendingSection,
  appearance: AppearanceSection,
  notifications: NotificationsSection,
  ai: AISection,
  spam: SpamSection,
  integrations: IntegrationsSection,
  security: SecuritySection,
  users: UsersSection,
  data: DataSection,
  autoreply: AutoReplySection,
  templates: TemplatesSection,
  quicksteps: QuickStepsSection,
  groups: ContactGroupsSection,
  blocked: BlockedSendersSection,
};

export default function SettingsWindow() {
  const section = useSettingsModal((s) => s.section);
  const params = useSettingsModal((s) => s.params);
  const setSection = useSettingsModal((s) => s.setSection);
  const closeSettings = useSettingsModal((s) => s.closeSettings);
  const user = useCurrentUser();
  const reduceMotion = useSettings().data?.appearance.reduceMotion ?? false;
  const isAdmin = user?.role === 'admin';
  const visible = SECTIONS.filter((s) => !s.adminOnly || isAdmin);
  const active = visible.find((s) => s.id === section) ?? visible[0];

  const [query, setQuery] = useState('');
  const [mobilePane, setMobilePane] = useState<'nav' | 'content'>('content');
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Escape closes the window — unless a modal stacked on top (confirm, editor, wizard…) is open; that one handles Escape itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      const top = modals[modals.length - 1];
      if (top && rootRef.current && !top.contains(rootRef.current)) return;
      closeSettings();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeSettings]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setScrolled(false);
  }, [active.id]);

  const select = (id: SettingsSection) => {
    if (id !== section) setSection(id);
    setMobilePane('content');
  };

  const Section = COMPONENTS[active.id];

  return (
    <MotionConfig reducedMotion={reduceMotion ? 'always' : 'user'}>
    <div ref={rootRef} className="flex h-full min-h-0 w-full">
      <aside
        className={cn(
          'min-h-0 w-full shrink-0 flex-col border-r border-separator bg-fill md:flex md:w-[264px]',
          mobilePane === 'nav' ? 'flex' : 'hidden',
        )}
      >
        <SettingsNav sections={visible} active={active.id} onSelect={select} query={query} onQueryChange={setQuery} user={user} />
      </aside>

      <div className={cn('relative min-h-0 min-w-0 flex-1 flex-col md:flex', mobilePane === 'content' ? 'flex' : 'hidden')}>
        <div
          className={cn(
            'absolute inset-x-0 top-0 z-20 flex h-14 items-center justify-between gap-2 px-3 transition-[background,box-shadow,backdrop-filter] duration-200',
            scrolled && 'bg-glass-strong shadow-[inset_0_-1px_0_var(--separator)] backdrop-blur-xl',
          )}
        >
          <div className="flex items-center gap-2">
            <IconButton label="All settings" size="sm" className="md:hidden" onClick={() => setMobilePane('nav')}>
              <ChevronLeft />
            </IconButton>
            <AnimatePresence>
              {scrolled && (
                <motion.span className="truncate text-sm font-semibold text-fg md:pl-7" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.16 }}>
                  {active.label}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
          <div className="flex items-center gap-1.5">
            <SaveIndicator />
            <IconButton label="Close settings (Esc)" size="sm" variant="glass" onClick={closeSettings}>
              <X />
            </IconButton>
          </div>
        </div>

        <div ref={scrollRef} className="scroll-area min-h-0 flex-1 pt-6" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 28)}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={active.id}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0, transition: { type: 'spring', bounce: 0, duration: 0.32 } }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, transition: { duration: 0.1 } }}
            >
              <Section params={active.id === section ? params : {}} />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
    </MotionConfig>
  );
}
