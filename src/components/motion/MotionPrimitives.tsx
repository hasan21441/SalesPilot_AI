import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type HTMLMotionProps,
} from 'framer-motion';

/**
 * Shared Motion System Tokens for SalesPilot AI.
 * Strictly GPU-composited (transform + opacity) with 200-450ms natural easing.
 */
export const MOTION_EASE = [0.22, 1, 0.36, 1] as const;

export const MOTION_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.8,
};

export const MOTION_SPRING_SOFT = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 30,
  mass: 0.9,
};

export const MOTION_DURATION = {
  fast: 0.18,
  base: 0.28,
  slow: 0.42,
} as const;

/** Smooth page entrance wrapper (fade + subtle upward slide) */
export function PageTransition({
  children,
  className = '',
  transitionKey,
}: {
  children: React.ReactNode;
  className?: string;
  transitionKey?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      key={transitionKey}
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : MOTION_DURATION.base, ease: MOTION_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Staggered container for dashboard grids, cards, and form groups */
export function StaggerContainer({
  children,
  className = '',
  delay = 0,
  stagger = 0.055,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  stagger?: number;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : 'hidden'}
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            delayChildren: reduced ? 0 : delay,
            staggerChildren: reduced ? 0 : stagger,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Staggered item used inside StaggerContainer */
export function StaggerItem({
  children,
  className = '',
  y = 12,
  ...rest
}: HTMLMotionProps<'div'> & { y?: number }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      variants={{
        hidden: reduced ? { opacity: 1, y: 0 } : { opacity: 0, y },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: reduced ? 0 : MOTION_DURATION.base, ease: MOTION_EASE },
        },
      }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/** Viewport scroll-triggered reveal for landing sections (animates once) */
export function ScrollReveal({
  children,
  className = '',
  delay = 0,
  y = 16,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
}) {
  const reduced = useReducedMotion();
  if (reduced) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.14 }}
      transition={{ duration: MOTION_DURATION.slow, delay, ease: MOTION_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Smooth cubic ease-out number count-up (respects reduced motion) */
export function CountUpNumber({
  value,
  duration = 560,
  prefix = '',
  suffix = '',
  formatLocale = false,
  className = '',
}: {
  value: number;
  duration?: number;
  prefix?: string;
  suffix?: string;
  formatLocale?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(reduced ? safeTarget : 0);
  const prevRef = useRef<number>(reduced ? safeTarget : 0);

  useEffect(() => {
    if (reduced) {
      setDisplayValue(safeTarget);
      prevRef.current = safeTarget;
      return;
    }

    const from = prevRef.current;
    const to = safeTarget;
    if (from === to) return;

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = from + (to - from) * eased;
      setDisplayValue(progress >= 1 ? to : Math.round(current));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        prevRef.current = to;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [safeTarget, duration, reduced]);

  const formatted = formatLocale ? displayValue.toLocaleString('en-US') : String(displayValue);
  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

/** Professional 3-dot wave typing indicator for AI responses */
export function TypingIndicator({
  label,
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2 text-xs text-gray-500 ${className}`}>
      <span className="inline-flex items-center gap-1 text-[#D9571A]" aria-hidden="true">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </span>
      {label && <span>{label}</span>}
    </span>
  );
}

/** Subtle live status dot reserved strictly for active online/streaming states */
export function LivePulseDot({
  tone = 'emerald',
  className = '',
}: {
  tone?: 'emerald' | 'orange' | 'amber';
  className?: string;
}) {
  const color =
    tone === 'orange'
      ? 'bg-[#D9571A]'
      : tone === 'amber'
      ? 'bg-amber-500'
      : 'bg-emerald-500';
  return (
    <span className={`relative inline-flex h-2 w-2 shrink-0 ${className}`} aria-hidden="true">
      <span className={`live-pulse-ring absolute inline-flex h-full w-full rounded-full ${color}`} />
      <span className={`relative inline-flex rounded-full h-2 w-2 ${color}`} />
    </span>
  );
}

/** Smooth scale + fade modal with backdrop blur and reverse exit animation */
export function AnimatedModal({
  open,
  onClose,
  children,
  maxWidthClass = 'max-w-md',
  ariaLabel,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
  ariaLabel?: string;
}) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.2, ease: MOTION_EASE }}
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-[3px]"
          />
          <motion.div
            initial={reduced ? false : { opacity: 0, scale: 0.955, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: reduced ? 0 : 0.22, ease: MOTION_EASE }}
            className={`relative z-10 w-full ${maxWidthClass}`}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/** Smooth animated accordion/collapsible container */
export function AnimatedCollapse({
  open,
  children,
  className = '',
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="collapse"
          initial={reduced ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
          transition={{ duration: reduced ? 0 : 0.24, ease: MOTION_EASE }}
          className={`overflow-hidden ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Smooth animated drawer (left or right) with spring physics and backdrop blur */
export function AnimatedDrawer({
  open,
  onClose,
  side = 'left',
  children,
  panelClassName = 'w-[82vw] max-w-[310px]',
  ariaLabel = 'Close drawer',
}: {
  open: boolean;
  onClose: () => void;
  side?: 'left' | 'right';
  children: React.ReactNode;
  panelClassName?: string;
  ariaLabel?: string;
}) {
  const reduced = useReducedMotion();
  const xOffset = side === 'left' ? '-100%' : '100%';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className={`fixed inset-0 z-50 lg:hidden flex ${
            side === 'right' ? 'justify-end' : 'justify-start'
          }`}
        >
          <motion.button
            type="button"
            aria-label={ariaLabel}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.2, ease: MOTION_EASE }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={reduced ? false : { x: xOffset }}
            animate={{ x: 0 }}
            exit={reduced ? { opacity: 0 } : { x: xOffset }}
            transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 36 }}
            className={`relative z-10 h-full bg-white shadow-2xl ${panelClassName}`}
          >
            {children}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
