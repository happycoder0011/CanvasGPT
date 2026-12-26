/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: {
          bg: '#f4f1ea',
          surface: '#fbf9f4',
          border: '#ddd6c8',
          accent: '#2f3a34',
          highlight: '#9a3412',
          text: '#1c1917',
          muted: '#6f675c',
        },
      },
      boxShadow: {
        block: '0 1px 2px rgba(28,25,23,0.05)',
        'block-selected': '0 0 0 1px #2f3a34',
        chat: '0 8px 24px rgba(28,25,23,0.08)',
      },
      fontFamily: {
        sans: ['"Iowan Old Style"', 'Palatino', '"Palatino Linotype"', 'Georgia', 'ui-serif', 'serif'],
        ui: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
