/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--luna-font-sans)"],
      },
      colors: {
        luna: {
          canvas: "var(--luna-canvas)",
          surface: "var(--luna-surface)",
          "surface-raised": "var(--luna-surface-raised)",
          "surface-hover": "var(--luna-surface-hover)",
          border: "var(--luna-border)",
          "border-strong": "var(--luna-border-strong)",
          text: "var(--luna-text)",
          muted: "var(--luna-muted)",
          dim: "var(--luna-dim)",
          accent: "var(--luna-accent)",
          "accent-strong": "var(--luna-accent-strong)",
          "accent-soft": "var(--luna-accent-soft)",
          success: "var(--luna-success)",
          warning: "var(--luna-warning)",
          danger: "var(--luna-danger)",
          error: "var(--luna-error)",
          info: "var(--luna-info)",
        },
      },
    },
  },
  plugins: [],
};
