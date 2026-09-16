/** Shared motion vocabulary for the mail experience (critically damped by default — Apple-like, no gratuitous bounce). */
export const springs = {
  /** Default UI spring: quick, no overshoot */
  snappy: { type: 'spring', stiffness: 400, damping: 34 },
  /** Selection highlights sliding between rows */
  layout: { type: 'spring', stiffness: 520, damping: 42, mass: 0.9 },
  /** Panels / drawers */
  panel: { type: 'spring', bounce: 0, duration: 0.38 },
  /** Hero / illustration entrance (tiny bit of life) */
  hero: { type: 'spring', stiffness: 220, damping: 24 },
} as const;

export const easeOut = [0.2, 0.8, 0.2, 1] as const;

/** Fade + slide used for list items entering the list. */
export const rowEnter = {
  initial: { opacity: 0, y: -8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, height: 0, transition: { duration: 0.2, ease: easeOut } },
} as const;
