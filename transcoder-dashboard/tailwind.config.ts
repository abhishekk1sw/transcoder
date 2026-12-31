import type { Config } from "tailwindcss";

// Semantic colours come from CSS variables (app/globals.css), so one class works in light and dark.
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: v("canvas"),        // page background
        surface: v("surface"),      // cards, sidebar
        sunken: v("sunken"),        // inputs, table headers, hover
        line: v("line"),            // borders
        "line-strong": v("line-strong"),
        ink: v("ink"),              // main text
        "ink-2": v("ink-2"),        // secondary text
        "ink-3": v("ink-3"),        // muted text, icons
        brand: { DEFAULT: v("brand"), fg: v("brand-fg"), soft: v("brand-soft"), ink: v("brand-ink") },
        code: v("code"),            // log / error background
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.04)",
        pop: "0 10px 30px -10px rgb(15 23 42 / 0.25), 0 4px 10px -4px rgb(15 23 42 / 0.1)",
      },
      fontSize: { "2xs": ["11px", "16px"] },
      keyframes: {
        "fade-in": { from: { opacity: "0", transform: "translateY(4px)" }, to: { opacity: "1", transform: "none" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: { "fade-in": "fade-in .18s ease-out", shimmer: "shimmer 1.6s infinite" },
    },
  },
  plugins: [],
} satisfies Config;
