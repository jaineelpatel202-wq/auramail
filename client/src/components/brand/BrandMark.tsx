import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Brand } from '@shared/types';
import { cn } from '@/lib/utils';
import { useBrand } from './useBrand';

/*
 * The brand's 3D mark, built from CSS 3D transforms rather than WebGL so it costs nothing at nav-rail size and
 * renders crisply at any scale. Everything is drawn in `em` against a 10em box; `size` sets the font-size, so the
 * same markup serves a 40px logo and a 360px hero.
 *
 *   halo      a violet ring orbiting a glass core, both slowly turning
 *   obsidian  the envelope cut-out extruded into a solid block, lime face
 *   fold      a paper envelope whose flap opens and letter rises on hover or click
 *   classic   the original icon
 *
 * `track` makes it follow the pointer: over itself ('self') or anywhere on the page ('window').
 */
type Track = 'none' | 'self' | 'window';

const REST: Record<Brand, [number, number]> = { halo: [-12, 18], obsidian: [14, -24], fold: [18, -16], classic: [0, 0] };

export function BrandMark({
  size = 40,
  track = 'none',
  brand: forced,
  open: forcedOpen,
  className,
  label = 'AuraMail',
}: {
  size?: number;
  track?: Track;
  brand?: Brand;
  /** Fold only: hold the envelope open (otherwise it opens on hover/click when tracking). */
  open?: boolean;
  className?: string;
  label?: string;
}) {
  const current = useBrand();
  const brand = forced ?? current;
  const host = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState<[number, number]>(REST[brand]);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [clickOpen, setClickOpen] = useState(false);
  const reduce = typeof document !== 'undefined' && document.documentElement.classList.contains('reduce-motion');
  const strength = size < 80 ? 0.6 : 1;

  useEffect(() => setTilt(REST[brand]), [brand]);

  const aim = useCallback(
    (clientX: number, clientY: number, r: DOMRect) => {
      const x = Math.max(-0.5, Math.min(0.5, (clientX - r.left) / r.width - 0.5));
      const y = Math.max(-0.5, Math.min(0.5, (clientY - r.top) / r.height - 0.5));
      setTilt([-y * 50 * strength, x * 70 * strength]);
    },
    [strength],
  );

  useEffect(() => {
    if (track !== 'window' || reduce) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => aim(e.clientX, e.clientY, new DOMRect(0, 0, window.innerWidth, window.innerHeight)));
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
    };
  }, [track, reduce, aim]);

  const selfHandlers =
    track === 'self' && !reduce
      ? {
          onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => aim(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect()),
          onPointerEnter: () => setHoverOpen(true),
          onPointerLeave: () => {
            setTilt(REST[brand]);
            setHoverOpen(false);
          },
        }
      : {};

  if (brand === 'classic') {
    return <img src="/icon.svg" alt={label} aria-hidden={label ? undefined : true} className={className} style={{ width: size, height: size }} />;
  }

  const open = forcedOpen ?? (hoverOpen || clickOpen);
  const stage: CSSProperties = {
    transformStyle: 'preserve-3d',
    transition: 'transform 300ms cubic-bezier(.2,.8,.2,1)',
    transform: `rotateX(${tilt[0]}deg) rotateY(${tilt[1]}deg)`,
  };

  return (
    <div
      ref={host}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn('brand-mark relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size, fontSize: size / 10, perspective: `${size * 3.4}px` }}
      onClick={track !== 'none' && brand === 'fold' ? () => setClickOpen((o) => !o) : undefined}
      {...selfHandlers}
    >
      <div style={stage}>
        {brand === 'halo' && <Halo />}
        {brand === 'obsidian' && <Obsidian layers={size < 64 ? 5 : 11} />}
        {brand === 'fold' && <Fold open={open} />}
      </div>
    </div>
  );
}

function Halo() {
  return (
    <div className="brand-float relative" style={{ width: '9em', height: '9em', transformStyle: 'preserve-3d' }}>
      <div className="brand-spin-y absolute inset-0" style={{ transformStyle: 'preserve-3d' }}>
        <div
          className="absolute inset-0 rounded-full"
          style={{ border: '0.55em solid var(--brand-halo-ring)', boxShadow: '0 0 1.6em var(--brand-glow)', transform: 'rotateX(72deg)' }}
        />
      </div>
      <div className="brand-spin-x absolute" style={{ inset: '0.8em', transformStyle: 'preserve-3d' }}>
        <div className="absolute inset-0 rounded-full" style={{ border: '0.09em solid var(--brand-halo-orbit)', transform: 'rotateY(64deg)' }} />
      </div>
      <div
        className="absolute rounded-full"
        style={{
          left: '2.75em',
          top: '2.75em',
          width: '3.5em',
          height: '3.5em',
          background: 'radial-gradient(circle at 35% 30%, #ffffff 0%, #c9c1ff 35%, #5b3df5 75%, #2a1a8f 100%)',
          boxShadow: '0 0.9em 1.8em -0.4em var(--brand-glow)',
        }}
      />
    </div>
  );
}

const ENVELOPE =
  'M24 40 Q24 20 44 20 L236 20 Q256 20 256 40 L256 180 Q256 200 236 200 L44 200 Q24 200 24 180 Z M60 56 L140 124 L220 56 L220 164 L60 164 Z';

function Obsidian({ layers }: { layers: number }) {
  return (
    <div className="brand-bob relative" style={{ width: '10em', height: '7.86em', transformStyle: 'preserve-3d' }}>
      {Array.from({ length: layers }, (_, i) => {
        const front = i === layers - 1;
        const shade = 28 + Math.round((i / layers) * 44);
        return (
          <svg
            key={i}
            viewBox="0 0 280 220"
            className="absolute inset-0 h-full w-full"
            style={{ transform: `translateZ(${(i * 1.1) / layers}em)` }}
            aria-hidden
          >
            <path d={ENVELOPE} fillRule="evenodd" fill={front ? '#c8ff3d' : `rgb(${shade},${shade + 4},${shade - 6})`} />
          </svg>
        );
      })}
    </div>
  );
}

function Fold({ open }: { open: boolean }) {
  const ease = 'cubic-bezier(.2,.8,.2,1)';
  return (
    <div className="relative" style={{ width: '10em', height: '6.4em', transformStyle: 'preserve-3d' }}>
      <div className="absolute inset-0" style={{ borderRadius: '0.35em', background: 'var(--brand-fold-back)', boxShadow: '0 1.4em 2em -1em rgba(60,40,20,0.45)' }} />
      <div
        className="absolute flex flex-col"
        style={{
          left: '0.7em',
          right: '0.7em',
          top: '0.45em',
          height: '5em',
          borderRadius: '0.2em',
          background: '#ffffff',
          padding: '0.6em',
          gap: '0.34em',
          transition: `transform 600ms ${ease} 150ms`,
          transform: `translateZ(0.03em) translateY(${open ? -4 : 0}em)`,
        }}
      >
        <span style={{ height: '0.2em', width: '60%', borderRadius: 99, background: '#1c1a17' }} />
        <span style={{ height: '0.17em', width: '85%', borderRadius: 99, background: '#c9c0b0' }} />
        <span style={{ height: '0.17em', width: '75%', borderRadius: 99, background: '#c9c0b0' }} />
        <span style={{ height: '0.17em', width: '40%', borderRadius: 99, background: '#e8471c' }} />
      </div>
      <div
        className="absolute inset-0"
        style={{ borderRadius: '0.35em', background: 'var(--brand-fold-front)', clipPath: 'polygon(0 0, 50% 58%, 100% 0, 100% 100%, 0 100%)', transform: 'translateZ(0.07em)' }}
      />
      <div
        className="absolute inset-x-0 top-0"
        style={{
          height: '3.7em',
          background: 'var(--brand-fold-flap)',
          clipPath: 'polygon(0 0, 100% 0, 50% 100%)',
          transformOrigin: 'top center',
          transition: `transform 500ms ${ease}`,
          transform: `translateZ(0.1em) rotateX(${open ? 180 : 0}deg)`,
        }}
      />
      <div
        className="absolute rounded-full"
        style={{
          left: '4.4em',
          top: '3.25em',
          width: '1.2em',
          height: '1.2em',
          background: '#e8471c',
          boxShadow: '0 0.15em 0.35em rgba(150,40,10,0.4)',
          transform: 'translateZ(0.13em)',
          opacity: open ? 0 : 1,
          transition: 'opacity 200ms',
        }}
      />
    </div>
  );
}

/** The brand's name, set the way the brand sets it. */
export function Wordmark({ className, brand: forced }: { className?: string; brand?: Brand }) {
  const current = useBrand();
  const brand = forced ?? current;
  if (brand === 'halo') return <span className={cn('font-semibold tracking-[-0.04em] text-fg', className)}>auramail</span>;
  if (brand === 'obsidian') return <span className={cn('font-bold tracking-[0.02em] text-fg uppercase', className)}>AuraMail</span>;
  if (brand === 'fold') return <span className={cn('font-display tracking-[-0.01em] text-fg', className)} style={{ fontWeight: 400 }}>AuraMail</span>;
  return (
    <span className={cn('font-semibold tracking-[-0.03em] text-fg', className)}>
      Aura<span className="bg-gradient-to-r from-[#0a84ff] via-[#5e5ce6] to-[#af52de] bg-clip-text text-transparent">Mail</span>
    </span>
  );
}
