import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F6F8FA',
        surface: '#FFFFFF',
        border: '#E2E8F0',
        rail: '#0F172A',
        ink: '#0F172A',
        muted: '#475569',
        cobalt: {
          DEFAULT: '#1D4ED8',
          hover: '#1E40AF',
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
