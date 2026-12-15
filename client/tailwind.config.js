/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Sarabun', 'IBM Plex Sans Thai', 'sans-serif']
      },
      colors: {
        // พาเลตต์: 213843 · 468D8B · 74B3A8 · F6DAC0 · FEAF76 · DA6D58
        ink: '#213843', forest: '#468d8b', rust: '#da6d58', mustard: '#feaf76',
        sand: '#f6dac0', mist: '#74b3a8',
        // สีเน้นเดิมของเว็บ (blue-*) เปลี่ยนเป็นโทนเขียวน้ำทะเลของพาเลตต์ทั้งเว็บ
        blue: {
          50: '#eef6f4', 100: '#d9ebe7', 200: '#b3d8d0', 300: '#74b3a8', 400: '#5aa09a',
          500: '#468d8b', 600: '#3a7876', 700: '#2f6361', 800: '#264d4e', 900: '#213843',
        },
      },
    }
  },
  plugins: []
};
