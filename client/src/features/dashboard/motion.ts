import { useSettings } from '@/lib/hooks';

/** Critically-damped house spring (no overshoot) — used for entrances and layout. */
export const spring = { type: 'spring', stiffness: 400, damping: 34, mass: 0.8 } as const;
/** Softer spring for larger surfaces entering the page. */
export const softSpring = { type: 'spring', stiffness: 260, damping: 30 } as const;

/** Staggered card entrance with a slight 3D tip-in. */
export function enter(index = 0, step = 0.045) {
  return {
    initial: { opacity: 0, y: 14, rotateX: 5 },
    animate: { opacity: 1, y: 0, rotateX: 0 },
    transition: { ...softSpring, delay: Math.min(index * step, 0.5) },
    style: { transformPerspective: 1200 },
  } as const;
}

/** True when the user asked for reduced motion (app setting or OS). Pass to <MotionConfig reducedMotion=…>. */
export function useReducedMotionSetting(): 'always' | 'user' {
  const { data } = useSettings();
  return data?.appearance.reduceMotion ? 'always' : 'user';
}
