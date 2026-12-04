import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#090E1A',
        rail: '#0C1220',
        surface: '#111827',
        surfaceElevated: '#161F33',
        border: '#1F2A3F',
        ink: '#F8FAFC',
        muted: '#94A3B8',
        cobalt: {
          DEFAULT: '#22C55E',
          hover: '#16A34A',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          'Inter',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          'JetBrains Mono',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};

export default config;
