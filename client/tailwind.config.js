/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: {
          bg: '#F8F8F6',
          surface: '#FFFFFF',
          border: '#D4D4D8',
          // Input / control borders: #71717A is 4.8:1 on white (>= 3:1 for UI components).
          line: '#71717A',
          accent: '#18181B',
          link: '#1D4ED8',
          focus: '#1D4ED8',
          highlight: '#1D4ED8',
          mark: '#FEF08A',
          text: '#18181B',
          muted: '#3F3F46',
        },
      },
      boxShadow: {
        block: '0 1px 2px rgba(24,24,27,0.06)',
        'block-selected': '0 0 0 2px #1D4ED8',
        chat: '0 8px 24px rgba(24,24,27,0.10)',
      },
      fontFamily: {
        sans: ['"Iowan Old Style"', 'Palatino', '"Palatino Linotype"', 'Georgia', 'ui-serif', 'serif'],
        ui: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
