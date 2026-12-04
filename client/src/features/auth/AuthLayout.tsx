import { lazy, Suspense, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Lock, Sparkles, Zap } from 'lucide-react';
import { Backdrop } from '@/components/layout/Backdrop';
import { useTilt } from '@/lib/hooks';
import { BrandMark, Wordmark, useBrand } from '@/components/brand';

const Scene3D = lazy(() => import('./Scene3D'));

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const tilt = useTilt<HTMLDivElement>(4);
  const brand = useBrand();
  return (
    <div className="relative h-full w-full overflow-y-auto">
      <Backdrop />
      <div className="relative z-[1] mx-auto grid min-h-full max-w-6xl grid-cols-1 items-center gap-8 px-6 py-10 lg:grid-cols-[1.1fr_1fr]">
        <div className="relative hidden h-[560px] min-w-0 overflow-hidden lg:block">
          {brand === 'classic' ? (
            <Suspense fallback={null}>
              <Scene3D className="absolute inset-0" />
            </Suspense>
          ) : (
            <div className="absolute inset-x-0 top-0 bottom-28 flex items-center justify-center">
              <BrandMark size={340} track="window" />
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-4 px-4">
            <h1 className="text-5xl text-fg">
              <Wordmark />
            </h1>
            <div className="flex flex-wrap gap-2">
              {[
                { icon: <Sparkles />, label: 'Private on-device AI' },
                { icon: <Lock />, label: 'Encrypted at rest' },
                { icon: <Zap />, label: 'Every inbox, one view' },
              ].map((f) => (
                <span key={f.label} className="glass-soft inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8125rem] font-medium text-fg [&_svg]:size-3.5 [&_svg]:text-accent-text">
                  {f.icon}
                  {f.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        <motion.div
          initial={{ opacity: 0, y: 24, rotateX: 8 }}
          animate={{ opacity: 1, y: 0, rotateX: 0 }}
          transition={{ type: 'spring', stiffness: 220, damping: 26 }}
          style={{ transformPerspective: 1200 }}
          className="mx-auto w-full min-w-0 max-w-[420px]"
        >
          <div ref={tilt.ref} onMouseMove={tilt.onMouseMove} onMouseLeave={tilt.onMouseLeave} className="tilt glass-strong rounded-[28px] p-8">
            <div className="mb-6 flex items-center gap-3 lg:hidden">
              <BrandMark size={40} track="self" label="" />
              <Wordmark className="text-2xl" />
            </div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-fg">{title}</h2>
            <p className="mt-1 mb-6 text-sm text-fg-2">{subtitle}</p>
            {children}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
