import { useId } from 'react';
import { cn } from './cn';

export interface BrandMarkProps {
  /** Rendered width and height in px. */
  size?: number;
  className?: string;
}

/**
 * Paisa logo: the same artwork as `public/favicon.svg` and the home-screen icons,
 * so the brand looks identical inside and outside the app.
 */
export function BrandMark({ size = 56, className }: BrandMarkProps) {
  const gradientId = `paisa-brand-${useId().replace(/:/g, '')}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('shrink-0', className)}
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1="48"
          y1="24"
          x2="464"
          y2="488"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#294A84" />
          <stop offset=".55" stopColor="#1F3864" />
          <stop offset="1" stopColor="#132444" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${gradientId})`} />
      <rect
        x="14"
        y="14"
        width="484"
        height="484"
        rx="102"
        stroke="#fff"
        strokeOpacity=".14"
        strokeWidth="4"
      />
      <g transform="translate(-2 -17)">
        <path
          d="M162 152h148M162 217h184M222 152a65 65 0 0 1 0 130h-52l148 112"
          stroke="#fff"
          strokeWidth="30"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="352" cy="152" r="16" fill="#34D399" />
      </g>
    </svg>
  );
}
