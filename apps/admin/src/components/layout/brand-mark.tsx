import { cn } from '@/lib/cn';

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <defs>
        <linearGradient id="ds-brand-grad" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10B981" />
          <stop offset="52%" stopColor="#06B6D4" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#ds-brand-grad)" />
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        stroke="#FFFFFF"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <path
        d="M14 20H20.5C26.3 20 30 24.6 30 32C30 39.4 26.3 44 20.5 44H14V20Z"
        stroke="#FFFFFF"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M49.5 24.5C48.7 21.6 46 20 42.5 20C38.4 20 36 22.3 36 25.4C36 28.8 38.7 30.4 43 31.6C47.3 32.8 50 34.6 50 38.4C50 41.9 47 44.2 42.6 44.2C38.5 44.2 35.8 42.3 35 39.3"
        stroke="#FFFFFF"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
