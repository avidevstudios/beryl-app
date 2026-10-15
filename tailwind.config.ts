import type { Config } from "tailwindcss";

// Phase D-1: Beryl design tokens (docs/design/DESIGN_SPEC.md section 3).
// Every colour is an RGB triple CSS variable in app/globals.css, so Tailwind's
// opacity modifiers still work (bg-accent/10). Light values live on :root,
// dark values on .dark (dark is the default theme, see app/layout.tsx).
const rgb = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

// Orange used as text, borders or rings must be --accent-text (#B8460A in
// light, where #F26B1D is only 2.9:1 on white). Fills use --accent.
const accentText = {
  DEFAULT: rgb("accent-text"),
  hover: rgb("accent-text"),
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
        bg: rgb("bg"),
        surface: {
          DEFAULT: rgb("surface"),
          raised: rgb("surface-raised"),
        },
        border: {
          DEFAULT: rgb("border"),
          control: rgb("border-control"),
        },
        text: {
          DEFAULT: rgb("text"),
          muted: rgb("text-muted"),
        },
        accent: {
          DEFAULT: rgb("accent"),
          hover: rgb("accent-hover"),
          pressed: rgb("accent-pressed"),
          text: rgb("accent-text"),
        },
        "on-accent": rgb("on-accent"),
        success: rgb("success"),
        warning: rgb("warning"),
        danger: rgb("danger"),
        "bubble-sent-meta": rgb("bubble-sent-meta"),

        // Names the screens used before D-1, kept as aliases of the spec
        // tokens until D-2 restyles each screen.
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
        sans: ["var(--font-body)", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
        display: ["var(--font-display)", "var(--font-body)", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      fontSize: {
        // Nothing below 12 px. Page title 32 px, section title 20 px, both line-height 1.2.
        title: ["2rem", { lineHeight: "1.2" }],
        section: ["1.25rem", { lineHeight: "1.2" }],
      },
      // The spec allows 400 and 500 only; older screens ask for 600/700.
      fontWeight: {
        semibold: "500",
        bold: "500",
      },
      spacing: {
        gutter: "20px",
        "gutter-lg": "24px",
        "page-lg": "56px",
        tap: "44px",
        "tab-bar": "68px",
        rail: "88px",
        sidebar: "240px",
      },
      minHeight: { tap: "44px" },
      minWidth: { tap: "44px" },
      borderRadius: {
        sm: "6px",
        DEFAULT: "8px",
        md: "8px",
        lg: "12px",
        xl: "16px",
        "2xl": "24px",
        card: "12px",
        glass: "16px",
        chip: "22px",
        bar: "24px",
        bubble: "16px",
        tail: "4px",
      },
      borderWidth: { hairline: "0.5px" },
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
