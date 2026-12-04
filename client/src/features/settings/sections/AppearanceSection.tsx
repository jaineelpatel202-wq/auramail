import type { CSSProperties } from 'react';
import { motion } from 'motion/react';
import { Check, Rows2, Rows3, Waves } from 'lucide-react';
import type { AccentColor, Backdrop, Brand, ThemeMode, UserSettings } from '@shared/types';
import { BrandMark } from '@/components/brand';
import { SegmentedControl } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { useIsDark } from '../data';
import { LoadError, RowsSkeleton, SectionPage, SettingRow, SettingsCard, SettingsGroup, ToggleRow, spring } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';

/*
 * The brands, with fixed preview colours (light, dark) so each card shows that brand however the app is
 * currently dressed. Values mirror the [data-brand] blocks in styles/index.css.
 */
const BRAND_OPTIONS: { value: Brand; label: string; hint: string; font: string; light: BrandSwatch; dark: BrandSwatch }[] = [
  {
    value: 'halo',
    label: 'Halo',
    hint: 'Light and minimal, one violet accent',
    font: "'Geist Variable', sans-serif",
    light: { bg: '#f4f4f2', panel: '#ffffff', text: '#0b0b0f', muted: '#dcdce2', accent: '#5b3df5' },
    dark: { bg: '#0b0b0f', panel: '#16161c', text: '#f5f5f7', muted: '#2c2c36', accent: '#6a4fff' },
  },
  {
    value: 'obsidian',
    label: 'Obsidian',
    hint: 'Dark and cinematic, acid-lime signal',
    font: "'Space Grotesk Variable', sans-serif",
    light: { bg: '#ededef', panel: '#ffffff', text: '#0a0a0c', muted: '#d6d6dc', accent: '#1a1a1f' },
    dark: { bg: '#0a0a0c', panel: '#141418', text: '#f4f4f6', muted: '#26262e', accent: '#c8ff3d' },
  },
  {
    value: 'fold',
    label: 'Fold',
    hint: 'Warm paper, editorial serif',
    font: "'Instrument Serif', serif",
    light: { bg: '#f3efe7', panel: '#fbf8f2', text: '#1c1a17', muted: '#e5dccd', accent: '#c93a12' },
    dark: { bg: '#171410', panel: '#221e19', text: '#f3efe7', muted: '#3a3229', accent: '#c2451b' },
  },
  {
    value: 'classic',
    label: 'Classic',
    hint: 'The original liquid glass',
    font: 'inherit',
    light: { bg: '#e9edf4', panel: 'rgba(255,255,255,0.8)', text: '#0a0c10', muted: '#d5dbe6', accent: '#0a6cff' },
    dark: { bg: '#07080c', panel: 'rgba(32,34,44,0.9)', text: '#f6f7f9', muted: '#2a2d38', accent: '#2f86ff' },
  },
];
type BrandSwatch = { bg: string; panel: string; text: string; muted: string; accent: string };

const ACCENTS: { value: AccentColor; label: string }[] = [
  { value: 'blue', label: 'Blue' },
  { value: 'indigo', label: 'Indigo' },
  { value: 'violet', label: 'Violet' },
  { value: 'pink', label: 'Pink' },
  { value: 'rose', label: 'Rose' },
  { value: 'orange', label: 'Orange' },
  { value: 'amber', label: 'Amber' },
  { value: 'emerald', label: 'Emerald' },
  { value: 'teal', label: 'Teal' },
  { value: 'cyan', label: 'Cyan' },
  { value: 'graphite', label: 'Graphite' },
];

const BACKDROPS: { value: Backdrop; label: string }[] = [
  { value: 'aurora', label: 'Aurora' },
  { value: 'ocean', label: 'Ocean' },
  { value: 'sunset', label: 'Sunset' },
  { value: 'forest', label: 'Forest' },
  { value: 'mono', label: 'Mono' },
];

const MODES: { value: ThemeMode; label: string; hint: string }[] = [
  { value: 'light', label: 'Light', hint: 'Default' },
  { value: 'dark', label: 'Dark', hint: 'Easy on the eyes' },
  { value: 'system', label: 'Automatic', hint: 'Follows your device' },
];

const SURFACES: { value: UserSettings['appearance']['surface']; label: string; hint: string }[] = [
  { value: 'glass', label: 'Glass', hint: 'Frosted panels over a soft backdrop' },
  { value: 'solid', label: 'Solid', hint: 'Plain panels, crisp edges, no blur' },
];

const GLASS: { value: UserSettings['appearance']['glass']; label: string; hint: string }[] = [
  { value: 'subtle', label: 'Subtle', hint: 'More solid, calmer' },
  { value: 'standard', label: 'Standard', hint: 'Balanced frost' },
  { value: 'strong', label: 'Strong', hint: 'Most translucent' },
];

/* CSS variables for the tokens that have no attribute selector of their own (the defaults). */
const LIGHT_BLUE = '#0a6cff';
const LIGHT_AURORA = { '--orb-1': '#7cc4ff', '--orb-2': '#c7a4ff', '--orb-3': '#ffc6a8', '--orb-4': '#9ff0d8' };

export function AppearanceSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const isDark = useIsDark();
  if (!settings) return <SectionPage id="appearance">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const a = settings.appearance;
  const surface = a.surface ?? 'glass';
  const brand: Brand = a.brand ?? 'halo';
  const brandMeta = BRAND_OPTIONS.find((b) => b.value === brand) ?? BRAND_OPTIONS[0];
  // "Blue" is the default accent; under a brand it means the brand's own colour.
  const accents = brand === 'classic' ? ACCENTS : ACCENTS.map((x) => (x.value === 'blue' ? { ...x, label: `${brandMeta.label} (brand)` } : x));
  const accentLabel = accents.find((x) => x.value === a.accent)?.label;

  return (
    <SectionPage id="appearance">
      <SettingsGroup title="Brand">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="radiogroup" aria-label="Brand">
          {BRAND_OPTIONS.map((b) => {
            const selected = brand === b.value;
            const p = isDark ? b.dark : b.light;
            return (
              <button
                key={b.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => save({ appearance: { brand: b.value, accent: 'blue' } })}
                className="group flex flex-col items-center gap-2.5 text-center"
              >
                <span
                  className={cn(
                    'relative flex aspect-[4/3] w-full flex-col overflow-hidden rounded-[14px] border transition-[box-shadow,border-color,transform] duration-200 group-active:scale-[0.98]',
                    selected ? 'border-accent shadow-[0_0_0_3px_var(--accent)]' : 'border-separator group-hover:shadow-[0_0_0_3px_var(--fill-active)]',
                  )}
                  style={{ background: p.bg }}
                >
                  <span className="flex flex-1 items-center justify-center">
                    <BrandMark brand={b.value} size={54} track="self" label="" />
                  </span>
                  <span className="mx-2.5 mb-2.5 flex items-center gap-1.5 rounded-[8px] px-2 py-1.5" style={{ background: p.panel }}>
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.accent }} />
                    <span className="h-1.5 flex-1 rounded-full" style={{ background: p.muted }} />
                    <span className="text-[0.8125rem] leading-none" style={{ color: p.text, fontFamily: b.font }}>
                      Aa
                    </span>
                  </span>
                </span>
                <span>
                  <span className={cn('block text-[0.8125rem] font-semibold', selected ? 'text-accent-text' : 'text-fg')}>{b.label}</span>
                  <span className="block text-xs text-fg-3">{b.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>

      <SettingsGroup title="Appearance">
        <div className="grid grid-cols-3 gap-3 sm:gap-5" role="radiogroup" aria-label="Theme">
          {MODES.map((m) => {
            const selected = a.mode === m.value;
            return (
              <button key={m.value} type="button" role="radio" aria-checked={selected} onClick={() => save({ appearance: { mode: m.value } })} className="group flex flex-col items-center gap-2.5 text-center">
                <span
                  className={cn(
                    'relative block aspect-[16/10] w-full overflow-hidden rounded-[14px] border transition-[box-shadow,border-color,transform] duration-200 group-active:scale-[0.98]',
                    selected ? 'border-accent shadow-[0_0_0_3px_var(--accent)]' : 'border-separator group-hover:shadow-[0_0_0_3px_var(--fill-active)]',
                  )}
                >
                  {m.value === 'system' ? (
                    <>
                      <MiniWindow dark={false} />
                      <span className="absolute inset-0" style={{ clipPath: 'polygon(58% 0, 100% 0, 100% 100%, 42% 100%)' }}>
                        <MiniWindow dark />
                      </span>
                    </>
                  ) : (
                    <MiniWindow dark={m.value === 'dark'} />
                  )}
                </span>
                <span>
                  <span className={cn('block text-[0.8125rem] font-semibold', selected ? 'text-accent-text' : 'text-fg')}>{m.label}</span>
                  <span className="block text-xs text-fg-3">{m.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>

      <SettingsCard>
        <SettingRow
          label="Accent color"
          description={`${accentLabel} — used for buttons, selection and highlights.`}
          stacked
          control={
            <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Accent color">
              {accents.map((c) => {
                const selected = a.accent === c.value;
                const style: CSSProperties = { background: 'var(--accent)' };
                if (c.value === 'blue' && brand !== 'classic') (style as Record<string, string>)['--accent'] = (isDark ? brandMeta.dark : brandMeta.light).accent;
                else if (c.value === 'blue' && !isDark) (style as Record<string, string>)['--accent'] = LIGHT_BLUE;
                const checkColor = c.value === 'blue' && brand === 'obsidian' ? (isDark ? '#0a0a0c' : '#c8ff3d') : '#ffffff';
                return (
                  <button
                    key={c.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={c.label}
                    title={c.label}
                    onClick={() => save({ appearance: { accent: c.value } })}
                    className="group relative flex size-9 items-center justify-center rounded-full"
                  >
                    <span
                      data-accent={c.value}
                      className={cn(
                        isDark && 'dark',
                        'flex size-7 items-center justify-center rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.3),inset_0_-1px_2px_rgba(0,0,0,0.18)] transition-transform duration-150 group-hover:scale-110 group-active:scale-95',
                      )}
                      style={style}
                    >
                      {selected && (
                        <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', bounce: 0.35, duration: 0.35 }}>
                          <Check className="size-4" style={{ color: checkColor }} strokeWidth={3} />
                        </motion.span>
                      )}
                    </span>
                    {selected && <motion.span layoutId="accent-ring" className="absolute inset-0 rounded-full border-2 border-accent" transition={spring} />}
                  </button>
                );
              })}
            </div>
          }
        />
        {surface === 'glass' && (
        <SettingRow
          label="Backdrop"
          description="The softly moving colors behind the glass."
          stacked
          control={
            <div className="grid w-full grid-cols-3 gap-3 sm:grid-cols-5" role="radiogroup" aria-label="Backdrop">
              {BACKDROPS.map((b) => {
                const selected = a.backdrop === b.value;
                const vars: Record<string, string> = b.value === 'aurora' && !isDark ? { ...LIGHT_AURORA } : {};
                if (!isDark) vars['--bg'] = '#e9edf4';
                return (
                  <button key={b.value} type="button" role="radio" aria-checked={selected} onClick={() => save({ appearance: { backdrop: b.value } })} className="group flex flex-col items-center gap-1.5">
                    <span
                      data-backdrop={b.value}
                      className={cn(
                        isDark && 'dark',
                        'block h-14 w-full rounded-[12px] border transition-[box-shadow,border-color,transform] duration-200 group-active:scale-[0.97]',
                        selected ? 'border-accent shadow-[0_0_0_3px_var(--accent)]' : 'border-separator group-hover:shadow-[0_0_0_3px_var(--fill-active)]',
                      )}
                      style={{
                        ...(vars as CSSProperties),
                        background:
                          'radial-gradient(circle at 18% 22%, var(--orb-1), transparent 58%), radial-gradient(circle at 85% 18%, var(--orb-2), transparent 55%), radial-gradient(circle at 45% 105%, var(--orb-3), transparent 60%), radial-gradient(circle at 92% 92%, var(--orb-4), transparent 50%), var(--bg)',
                      }}
                    />
                    <span className={cn('text-xs font-medium', selected ? 'text-accent-text' : 'text-fg-2')}>{b.label}</span>
                  </button>
                );
              })}
            </div>
          }
        />
        )}
      </SettingsCard>

      <SettingsGroup title="Surface">
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Surface style">
          {SURFACES.map((t) => {
            const selected = surface === t.value;
            return (
              <button key={t.value} type="button" role="radio" aria-checked={selected} onClick={() => save({ appearance: { surface: t.value } })} className="group flex flex-col items-center gap-2 text-center">
                <span
                  data-surface={t.value}
                  className={cn(
                    'relative block h-[84px] w-full overflow-hidden rounded-[14px] border transition-[box-shadow,border-color,transform] duration-200 group-active:scale-[0.98]',
                    isDark && 'dark',
                    selected ? 'border-accent shadow-[0_0_0_3px_var(--accent)]' : 'border-separator group-hover:shadow-[0_0_0_3px_var(--fill-active)]',
                  )}
                  style={{ background: 'var(--bg)' }}
                >
                  {t.value === 'glass' && (
                    <>
                      <span className="absolute -top-4 -left-3 size-16 rounded-full" style={{ background: 'var(--orb-1)' }} />
                      <span className="absolute -right-2 -bottom-6 size-16 rounded-full" style={{ background: 'var(--orb-2)' }} />
                    </>
                  )}
                  <span className="glass absolute inset-x-4 top-4 bottom-4 flex items-center gap-2 px-3" style={{ borderRadius: 'var(--radius)' }}>
                    <span className="size-4 shrink-0 rounded-full bg-accent" />
                    <span className="flex flex-1 flex-col gap-1">
                      <span className="h-1.5 w-4/5 rounded-full bg-fg" />
                      <span className="h-1.5 w-3/5 rounded-full bg-fg-3" />
                    </span>
                  </span>
                </span>
                <span>
                  <span className={cn('block text-[0.8125rem] font-semibold', selected ? 'text-accent-text' : 'text-fg')}>{t.label}</span>
                  <span className="block text-xs text-fg-3">{t.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>

      {surface === 'glass' && (
      <SettingsGroup title="Glass">
        <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Glass intensity">
          {GLASS.map((g) => {
            const selected = a.glass === g.value;
            const paneVars: Record<string, string> = {};
            if (g.value === 'standard') {
              paneVars['--glass-blur'] = '28px';
              if (!isDark) paneVars['--glass'] = 'rgba(255, 255, 255, 0.74)';
            }
            return (
              <button key={g.value} type="button" role="radio" aria-checked={selected} onClick={() => save({ appearance: { glass: g.value } })} className="group flex flex-col items-center gap-2 text-center">
                <span
                  className={cn(
                    'relative block h-[84px] w-full overflow-hidden rounded-[14px] border transition-[box-shadow,border-color,transform] duration-200 group-active:scale-[0.98]',
                    selected ? 'border-accent shadow-[0_0_0_3px_var(--accent)]' : 'border-separator group-hover:shadow-[0_0_0_3px_var(--fill-active)]',
                  )}
                  style={{ background: 'var(--bg)' }}
                >
                  <span className="absolute -top-4 -left-3 size-16 rounded-full" style={{ background: 'var(--orb-1)' }} />
                  <span className="absolute -right-2 -bottom-6 size-16 rounded-full" style={{ background: 'var(--orb-2)' }} />
                  <span className="absolute top-6 left-1/2 size-9 rounded-full" style={{ background: 'var(--orb-3)' }} />
                  <span data-glass={g.value} className={cn(isDark && 'dark', 'glass absolute inset-x-4 top-4 bottom-4 flex items-center gap-2 rounded-[10px] px-3')} style={paneVars as CSSProperties}>
                    <span className="size-4 shrink-0 rounded-full bg-accent" />
                    <span className="flex flex-1 flex-col gap-1">
                      <span className="h-1.5 w-4/5 rounded-full bg-fg" />
                      <span className="h-1.5 w-3/5 rounded-full bg-fg-3" />
                    </span>
                  </span>
                </span>
                <span>
                  <span className={cn('block text-[0.8125rem] font-semibold', selected ? 'text-accent-text' : 'text-fg')}>{g.label}</span>
                  <span className="block text-xs text-fg-3">{g.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>
      )}

      <SettingsGroup title="Layout & text">
        <SettingsCard>
          <SettingRow
            label="Density"
            description={a.density === 'compact' ? 'Tighter rows — more messages on screen.' : 'Airy rows with generous spacing.'}
            control={
              <SegmentedControl
                value={a.density}
                onChange={(v) => save({ appearance: { density: v } })}
                options={[
                  { value: 'comfortable', label: 'Comfortable', icon: <Rows2 /> },
                  { value: 'compact', label: 'Compact', icon: <Rows3 /> },
                ]}
              />
            }
          />
          <SettingRow
            label="Text size"
            description="Scales text across the whole app."
            control={
              <SegmentedControl
                value={a.fontSize}
                onChange={(v) => save({ appearance: { fontSize: v } })}
                options={[
                  { value: 'small', label: <span className="text-[11px] font-semibold">Aa</span> },
                  { value: 'medium', label: <span className="text-[13px] font-semibold">Aa</span> },
                  { value: 'large', label: <span className="text-[15.5px] font-semibold">Aa</span> },
                ]}
              />
            }
          />
          <ToggleRow
            icon={<Waves className="size-[18px] text-fg-2" />}
            label="Reduce motion"
            description="Replace sliding and springy animations with simple fades."
            checked={a.reduceMotion}
            onChange={(v) => save({ appearance: { reduceMotion: v } })}
          />
        </SettingsCard>
      </SettingsGroup>
    </SectionPage>
  );
}

/** Miniature AuraMail window used in the theme picker — fixed palettes so it previews the mode, not the current theme. */
function MiniWindow({ dark }: { dark: boolean }) {
  const p = dark
    ? { bg: '#07080c', orbA: '#1d4ed8', orbB: '#7c3aed', glass: 'rgba(32,34,44,0.84)', edge: 'rgba(255,255,255,0.1)', strong: 'rgba(246,247,249,0.9)', soft: 'rgba(246,247,249,0.28)', side: 'rgba(255,255,255,0.04)' }
    : { bg: '#e9edf4', orbA: '#7cc4ff', orbB: '#c7a4ff', glass: 'rgba(255,255,255,0.82)', edge: 'rgba(15,23,42,0.08)', strong: 'rgba(10,12,16,0.78)', soft: 'rgba(10,12,16,0.16)', side: 'rgba(15,23,42,0.035)' };
  return (
    <span className="absolute inset-0 block overflow-hidden" style={{ background: p.bg }}>
      <span className="absolute -top-[20%] -left-[10%] block h-[80%] w-[55%] rounded-full blur-xl" style={{ background: p.orbA, opacity: dark ? 0.6 : 0.75 }} />
      <span className="absolute -right-[10%] -bottom-[25%] block h-[80%] w-[55%] rounded-full blur-xl" style={{ background: p.orbB, opacity: dark ? 0.55 : 0.7 }} />
      <span
        className="absolute top-[14%] right-[-4%] bottom-[-8%] left-[10%] flex overflow-hidden rounded-tl-[9px] backdrop-blur-md"
        style={{ background: p.glass, boxShadow: `0 0 0 1px ${p.edge}, 0 10px 24px -10px rgba(0,0,0,0.35)` }}
      >
        <span className="flex w-[30%] flex-col gap-[5px] p-[7%]" style={{ background: p.side }}>
          <span className="mb-1 flex gap-[3px]">
            <span className="block size-[5px] rounded-full bg-[#ff5f57]" />
            <span className="block size-[5px] rounded-full bg-[#febc2e]" />
            <span className="block size-[5px] rounded-full bg-[#28c840]" />
          </span>
          <span className="block h-[5px] w-[85%] rounded-full" style={{ background: 'var(--accent)' }} />
          <span className="block h-[5px] w-[70%] rounded-full" style={{ background: p.soft }} />
          <span className="block h-[5px] w-[78%] rounded-full" style={{ background: p.soft }} />
        </span>
        <span className="flex flex-1 flex-col gap-[6px] p-[6%]">
          {[0.9, 0.7, 0.8].map((w, i) => (
            <span key={i} className="flex items-center gap-[5px]">
              <span className="block size-[9px] shrink-0 rounded-full" style={{ background: i === 0 ? 'var(--accent)' : p.soft }} />
              <span className="flex flex-1 flex-col gap-[3px]">
                <span className="block h-[4px] rounded-full" style={{ width: `${w * 70}%`, background: p.strong }} />
                <span className="block h-[3px] rounded-full" style={{ width: `${w * 100}%`, background: p.soft }} />
              </span>
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}
