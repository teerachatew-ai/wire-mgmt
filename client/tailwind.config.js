/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Sarabun', 'IBM Plex Sans Thai', 'sans-serif']
      },
      colors: {
        ink: '#151513', forest: '#26594a', rust: '#bd431f', mustard: '#f2c94c',
        // สีเน้นเดิมของเว็บ (blue-*) เปลี่ยนเป็นโทนเขียวเข้มของธีมใหม่ทั้งเว็บ
        blue: {
          50: '#eef6f2', 100: '#dbebe3', 200: '#b9d7c9', 300: '#8dbba7', 400: '#5c9780',
          500: '#3d7a64', 600: '#26594a', 700: '#1f4a3d', 800: '#193b31', 900: '#132d25',
        },
      },
    }
  },
  plugins: []
};
