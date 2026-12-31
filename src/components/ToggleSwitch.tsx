import React from 'react';
import { motion } from 'framer-motion';

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  tone?: 'orange' | 'emerald' | 'blue';
  size?: 'sm' | 'md';
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  tone = 'emerald',
  size = 'md',
}: ToggleSwitchProps) {
  const activeBg =
    tone === 'orange'
      ? 'bg-[#D9571A]'
      : tone === 'blue'
      ? 'bg-[#1D74F5]'
      : 'bg-[#059669]';

  const trackClass = size === 'sm' ? 'h-6 w-11' : 'h-7 w-12';
  const knobClass = size === 'sm' ? 'h-4.5 w-4.5' : 'h-5.5 w-5.5';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex shrink-0 items-center rounded-full p-[3px] transition-colors duration-200 ${trackClass} ${
        checked ? 'justify-end' : 'justify-start'
      } ${
        disabled
          ? 'bg-gray-200 opacity-60 cursor-not-allowed'
          : checked
          ? activeBg
          : 'bg-gray-300'
      }`}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 560, damping: 32 }}
        className={`pointer-events-none inline-block rounded-full bg-white shadow-sm ${knobClass}`}
      />
    </button>
  );
}
