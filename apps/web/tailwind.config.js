/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // UI metrics are independent of the document font and respect A−/A+.
      fontSize: {
        xs: ['0.875rem', { lineHeight: '1.6' }],
        sm: ['0.9375rem', { lineHeight: '1.6' }],
        base: ['1rem', { lineHeight: '1.6' }],
        lg: ['1.125rem', { lineHeight: '1.6' }],
        xl: ['1.25rem', { lineHeight: '1.6' }],
        '2xl': ['1.75rem', { lineHeight: '1.5' }],
        '3xl': ['2rem', { lineHeight: '1.5' }],
      },
      fontFamily: {
        sans: ['var(--font-app)'],
        display: ['var(--font-app)'],
        mono: ['var(--font-app)'],
      },
      colors: {
        primary: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
          .map(shade => [shade, `rgb(var(--palette-primary-${shade}) / <alpha-value>)`])),
        accent: {
          300: '#f4d875',
          400: '#dab854',
          500: '#dab854',
        },
        sidebar: {
          DEFAULT: 'var(--color-sidebar)',
          active: 'var(--color-sidebar-active)',
          hover: 'var(--color-sidebar-hover)',
          light: 'var(--color-surface-secondary)',
        },
        success: {
          50: 'var(--color-success-soft)',
          100: '#d5eddd',
          600: '#15803d',
          700: '#166534',
        },
        warning: {
          50: 'var(--color-warning-soft)',
          100: '#fef3c7',
          600: '#d97706',
          700: '#b45309',
        },
        danger: {
          50: 'var(--color-danger-soft)',
          100: '#f3d9d9',
          600: '#dc2626',
          700: '#b91c1c',
        },
        teal: {
          50: '#e6f3f1',
          600: '#0f766e',
          700: '#115e59',
        },
        purple: {
          50: '#f3edfe',
          600: '#7c3aed',
          700: '#6d28d9',
        },
        surface: {
          DEFAULT: 'rgb(var(--palette-surface) / <alpha-value>)',
          page: 'rgb(var(--palette-page) / <alpha-value>)',
          header: 'rgb(var(--palette-soft) / <alpha-value>)',
          muted: 'rgb(var(--palette-muted) / <alpha-value>)',
        },
        hairline: {
          DEFAULT: 'rgb(var(--palette-border) / <alpha-value>)',
          row: 'rgb(var(--palette-row) / <alpha-value>)',
          control: 'rgb(var(--palette-border-strong) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--palette-text) / <alpha-value>)',
          heading: 'rgb(var(--palette-text) / <alpha-value>)',
          secondary: 'rgb(var(--palette-secondary) / <alpha-value>)',
          muted: 'rgb(var(--palette-faint) / <alpha-value>)',
          faint: 'rgb(var(--palette-faint) / <alpha-value>)',
        },
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        elevated: 'var(--shadow-elevated)',
        action: 'var(--shadow-action)',
        nav: 'var(--shadow-nav)',
      },
      borderRadius: {
        life: 'var(--radius-default)',
        card: 'var(--radius-card)',
        large: 'var(--radius-large)',
        modal: 'var(--radius-modal)',
      },
      // Keep every application layer in one named scale. Components should
      // use these names instead of introducing one-off z-index values.
      zIndex: {
        background: '0',
        content: '10',
        card: '20',
        sidebar: '30',
        'mobile-backdrop': '40',
        header: '50',
        'mobile-drawer': '60',
        dropdown: '100',
        popover: '120',
        tooltip: '150',
        'modal-backdrop': '900',
        modal: '1000',
        'modal-popover': '1050',
        toast: '1100',
        'global-loading': '1200',
      },
    },
  },
  plugins: [],
};
