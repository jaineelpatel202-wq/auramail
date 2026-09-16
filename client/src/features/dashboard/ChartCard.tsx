import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { enter } from './motion';

/** Glass figure that owns a chart's title, caption and actions (e.g. the chart/table toggle). */
export function ChartCard({
  title,
  description,
  actions,
  children,
  className,
  index = 0,
  dimmed,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  index?: number;
  /** Refetching: hold the previous render at reduced opacity (no skeleton flash). */
  dimmed?: boolean;
  id?: string;
}) {
  return (
    <motion.section {...enter(index)} aria-labelledby={id ? `${id}-title` : undefined} className={cn('glass depth-card flex w-full min-w-0 flex-col rounded-[var(--radius-xl)] p-5 sm:p-6', className)}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={id ? `${id}-title` : undefined} className="text-[0.9375rem] font-semibold tracking-tight text-fg">
            {title}
          </h2>
          {description && <p className="text-[0.8125rem] text-fg-2">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      <div className={cn('flex min-h-0 flex-1 flex-col transition-opacity duration-200', dimmed && 'opacity-55')}>{children}</div>
    </motion.section>
  );
}

export function CardEmpty({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center rounded-2xl bg-fill px-4 py-10 text-center text-sm text-fg-2">{children}</div>;
}
