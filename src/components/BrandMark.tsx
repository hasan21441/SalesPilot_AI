import React from 'react';

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  inverted?: boolean;
}

export function BrandMark({ size = 'md', inverted = false }: BrandMarkProps) {
  const textSize =
    size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-lg' : 'text-[21px]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-display font-bold tracking-tight whitespace-nowrap shrink-0 select-none ${textSize} ${
        inverted ? 'text-white' : 'text-[#111827]'
      }`}
    >
      <span className="inline-flex items-center">
        SalesPil
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="mx-[0.5px] -mb-[1px]"
        >
          <path d="M8 1.5L14.5 13.5H1.5L8 1.5Z" fill="#E85D1A" />
        </svg>
        t
      </span>
      <span className={inverted ? 'text-orange-200 font-semibold' : 'text-[#D9571A] font-semibold'}>
        AI
      </span>
    </span>
  );
}
