import React from 'react';
import { Globe, Phone } from 'lucide-react';
import type { ChannelType } from '../types/saas';

interface ChannelGlyphProps {
  channel: ChannelType;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function ChannelGlyph({ channel, size = 'sm' }: ChannelGlyphProps) {
  const dim =
    size === 'xs'
      ? 'w-4 h-4'
      : size === 'sm'
      ? 'w-5 h-5'
      : size === 'md'
      ? 'w-8 h-8'
      : 'w-10 h-10';

  const iconDim =
    size === 'xs' ? 11 : size === 'sm' ? 13 : size === 'md' ? 18 : 22;

  if (channel === 'facebook') {
    return (
      <span
        className={`${dim} rounded-full bg-[#1877F2] text-white inline-flex items-center justify-center shrink-0`}
        title="Facebook Messenger"
      >
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5z" />
        </svg>
      </span>
    );
  }

  if (channel === 'instagram') {
    return (
      <span
        className={`${dim} rounded-xl bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white inline-flex items-center justify-center shrink-0`}
        title="Instagram"
      >
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect width="18" height="18" x="3" y="3" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      </span>
    );
  }

  if (channel === 'whatsapp') {
    return (
      <span
        className={`${dim} rounded-full bg-[#16A34A] text-white inline-flex items-center justify-center shrink-0`}
        title="WhatsApp"
      >
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
      </span>
    );
  }

  if (channel === 'phone') {
    return (
      <span
        className={`${dim} rounded-full bg-emerald-50 text-emerald-700 inline-flex items-center justify-center shrink-0`}
        title="Phone Order"
      >
        <Phone size={iconDim} />
      </span>
    );
  }

  return (
    <span
      className={`${dim} rounded-full bg-orange-50 text-[#D9571A] inline-flex items-center justify-center shrink-0`}
      title="Website"
    >
      <Globe size={iconDim} />
    </span>
  );
}
