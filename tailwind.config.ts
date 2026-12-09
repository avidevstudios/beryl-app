import type { Config } from "tailwindcss";

// Phase UI: the new look's tokens (docs/design/new-ui/README.md). Every colour
// is an RGB triple CSS variable in app/globals.css, so Tailwind's opacity
// modifiers still work (bg-accent/10). One dark theme.
const rgb = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const accentText = {
  DEFAULT: rgb("accent-text"),
  hover: rgb("accent-hover"),
  foreground: rgb("on-accent"),
};

const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./features/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        bg: { DEFAULT: rgb("bg"), deep: rgb("bg-deep") },
        surface: {
          DEFAULT: rgb("surface"),
          raised: rgb("surface-raised"),
        },
        // card-line (.12) and row-line (.10); controls a touch stronger (.2).
        border: {
          DEFAULT: "rgb(var(--line) / 0.12)",
          row: "rgb(var(--line) / 0.10)",
          control: "rgb(var(--line) / 0.2)",
        },
        line: rgb("line"),
        text: {
          DEFAULT: rgb("text"),
          2: rgb("text-2"),
          muted: rgb("text-muted"),
        },
        accent: {
          DEFAULT: rgb("accent"),
          hover: rgb("accent-hover"),
          pressed: rgb("accent-pressed"),
          text: rgb("accent-text"),
          soft: "rgb(var(--accent) / 0.12)",
        },
        "on-accent": rgb("on-accent"),
        light: rgb("light"),
        success: rgb("success"),
        warning: rgb("warning"),
        danger: { DEFAULT: rgb("danger"), strong: rgb("danger-strong") },
        "bubble-sent": rgb("bubble-sent"),
        "bubble-sent-meta": rgb("bubble-sent-meta"),
        avatar: rgb("avatar"),

        // Older names, kept as aliases of the tokens.
        background: rgb("bg"),
        "surface-elevated": rgb("surface-raised"),
        primary: {
          DEFAULT: rgb("accent"),
          hover: rgb("accent-hover"),
          foreground: rgb("on-accent"),
        },
        error: rgb("danger"),
      },
      textColor: { primary: accentText },
      borderColor: { primary: accentText },
      ringColor: { primary: accentText },
      outlineColor: { primary: accentText },
      accentColor: { primary: accentText },
      fontFamily: {
        sans: ["var(--font-body)", "Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
        display: ["var(--font-body)", "Inter", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      fontSize: {
        // Page titles 24 px / 800, section titles 17 px / 700 (README "Type").
        title: ["1.5rem", { lineHeight: "1.2", letterSpacing: "-0.5px", fontWeight: "800" }],
        "title-lg": ["1.625rem", { lineHeight: "1.2", letterSpacing: "-0.6px", fontWeight: "800" }],
        section: ["1.0625rem", { lineHeight: "1.3", fontWeight: "700" }],
      },
      spacing: {
        gutter: "20px",
        "gutter-lg": "24px",
        "page-lg": "56px",
        tap: "44px",
        "tab-bar": "68px",
        rail: "88px",
        sidebar: "248px",
      },
      minHeight: { tap: "44px" },
      minWidth: { tap: "44px" },
      // Cards 20 to 22, inputs 16, buttons and chips fully round (README "Shapes").
      borderRadius: {
        sm: "8px",
        DEFAULT: "12px",
        md: "14px",
        lg: "20px",
        xl: "22px",
        "2xl": "26px",
        card: "20px",
        input: "16px",
        glass: "20px",
        chip: "9999px",
        bar: "26px",
        bubble: "18px",
        tail: "6px",
      },
      borderWidth: { hairline: "1px" },
      // The design's alpha steps (accent-soft .12, lines .10 to .20, notes .08 and .35).
      opacity: { 8: "0.08", 12: "0.12", 14: "0.14", 16: "0.16", 18: "0.18", 35: "0.35", 45: "0.45", 85: "0.85" },
      boxShadow: {
        sm: "var(--shadow-raised)",
        DEFAULT: "var(--shadow-raised)",
        md: "var(--shadow-raised)",
        lg: "var(--shadow-overlay)",
        xl: "var(--shadow-overlay)",
        raised: "var(--shadow-raised)",
        overlay: "var(--shadow-overlay)",
      },
      transitionDuration: {
        DEFAULT: "var(--motion-base)",
        fast: "var(--motion-fast)",
        base: "var(--motion-base)",
        slow: "var(--motion-slow)",
      },
      zIndex: {
        raised: "10",
        nav: "30",
        popover: "40",
        sheet: "50",
        toast: "60",
        overlay: "70",
      },
      keyframes: {
        "pulse-dot": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.3" },
        },
        "slide-up": {
          from: { transform: "translateY(8px)", opacity: "0" },
          to: { transform: "translateY(0)", opacity: "1" },
        },
        "sheet-up": {
          from: { transform: "translateY(16px)", opacity: "0" },
          to: { transform: "translateY(0)", opacity: "1" },
        },
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        shimmer: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.55" },
        },
        // Phase C-1: the double-tap like.
        "heart-burst": {
          "0%": { transform: "translate(-50%, -50%) scale(0.4)", opacity: "0" },
          "20%": { transform: "translate(-50%, -50%) scale(1.15)", opacity: "1" },
          "70%": { transform: "translate(-50%, -50%) scale(1)", opacity: "1" },
          "100%": { transform: "translate(-50%, -90%) scale(1)", opacity: "0" },
        },
      },
      animation: {
        "pulse-dot": "pulse-dot 1.4s ease-in-out infinite",
        "slide-up": "slide-up var(--motion-fast) ease-out",
        "sheet-up": "sheet-up var(--motion-base) ease-out",
        "fade-in": "fade-in var(--motion-fast) ease-out",
        shimmer: "shimmer 1.6s ease-in-out infinite",
        "heart-burst": "heart-burst 800ms ease-out forwards",
      },
    },
  },
  plugins: [],
};

export default config;
