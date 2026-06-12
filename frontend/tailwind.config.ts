import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        opus: {
          // Legacy palette (kept so existing landing/auth/dashboard keep working
          // until the redesign swap-over). New work uses the `ink`/`flame`/signal
          // tokens below — see plan: dark + scarce orange "cockpit".
          purple: {
            900: '#4C1D95',
            800: '#5B21B6',
            700: '#6D28D9',
            600: '#7C3AED', // Primary
            500: '#8B5CF6',
            400: '#A78BFA',
            300: '#C4B5FD',
          },
          gold: {
            600: '#D97706',
            500: '#F59E0B', // Accent
            400: '#FBBF24',
          },
          dark: {
            900: '#0F172A', // Background
            800: '#1E293B',
            700: '#334155',
            600: '#475569',
          },
        },

        // ── Redesign: "cockpit" identity ──────────────────────────────────
        // ink = near-black chassis (10 = darkest). flame = the scarce orange
        // power signal — reserve for cursor / LIVE / record / primary CTA only.
        ink: {
          950: '#060606',
          900: '#0A0A0A', // base chassis
          800: '#111113',
          700: '#17181B',
          600: '#1E2024',
          500: '#2A2D33',
          400: '#3A3E46',
          300: '#5C616B',
          200: '#8A909B',
          100: '#C3C7CE',
        },
        flame: {
          600: '#E25500',
          500: '#FF6600', // primary orange
          400: '#FF8534',
          300: '#FFA866',
          glow: '#FF660033',
        },
        // Functional signal colors for the cockpit instrumentation.
        signal: {
          data: '#3DD6D0',   // cyan/teal — meters, data readouts
          ready: '#3FB950',  // green — ready/ok
          live: '#FF3B30',   // red — live/record
          warn: '#F5A623',   // amber — caution
        },

        // ── CUE DESIGN SYSTEM (canonical) ─────────────────────────────────
        // The single source of truth for the whole app. Warm near-black
        // surfaces (`ink` scale) + one electric-lime accent. Use these — not
        // raw hex, not opus.* (legacy), not flame/signal (abandoned cockpit).
        cue: {
          // Surfaces, darkest → lightest. bg=page, surface=card, raised=hover.
          bg: '#0B0A0A',
          surface: '#161514',
          raised: '#1E1C1A',
          overlay: '#1E1C1A',
          // Hairline borders (on dark, these are white-alpha in practice; named
          // here as solids for places that need an opaque line).
          line: '#2C2926',
          // Electric-lime accent scale.
          lime: {
            DEFAULT: '#C7F000',
            600: '#A6C800',
            500: '#C7F000',
            400: '#D6FF3A',
            300: '#E4FF73',
            dim: '#6B8000',  // gradient partner / pressed
          },
          // Text levels (use as text-cue-text, /muted, /faint).
          text: '#F5F4F2',
          muted: '#9A99A0',
          faint: '#69686F',
          // State colors tuned for the warm-dark theme.
          success: '#3FB950',
          danger: '#FF6B60',
          warn: '#F5A623',
          info: '#3DD6D0',
        },
      },
      borderRadius: {
        // Cue radii rhythm
        cue: '0.75rem',      // 12px — inputs, small cards
        'cue-lg': '1rem',    // 16px — cards
        'cue-xl': '1.5rem',  // 24px — panels, modals
      },
      boxShadow: {
        // Cue elevation — soft, deep, warm-dark friendly
        'cue-panel': '0 40px 100px -50px rgba(0,0,0,0.9)',
        'cue-card': '0 20px 50px -30px rgba(0,0,0,0.8)',
        'cue-lime': '0 0 0 1px rgba(199,240,0,0.4), 0 8px 30px -8px rgba(199,240,0,0.25)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'], // legacy
        mono: ['JetBrains Mono', 'monospace'],
        // Cue type: Fraunces display serif + Figtree humanist sans body.
        // Wired via next/font in app/layout (CSS vars below).
        display: ['var(--font-display)', 'Georgia', 'serif'],
        body: ['var(--font-body)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        cockpit: ['var(--font-cockpit-mono)', 'ui-monospace', 'monospace'],
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
        'gradient-conic': 'conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))',
        'opus-gradient': 'linear-gradient(135deg, #7C3AED 0%, #F59E0B 100%)',
        'opus-gradient-dark': 'linear-gradient(135deg, #4C1D95 0%, #D97706 100%)',
      },
      animation: {
        'fade-in': 'fadeIn 0.5s ease-in',
        'slide-up': 'slideUp 0.5s ease-out',
        'slide-up-fade': 'slideUpFade 0.4s ease-out',
        'slide-in-right': 'slideInRight 0.3s ease-out',
        'slide-out-right': 'slideOutRight 0.3s ease-in',
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'shimmer': 'shimmer 2s linear infinite',
        'scan': 'scan 3s linear infinite',
        'gradient-xy': 'gradient-xy 3s ease infinite',
        // ── Cockpit choreography: assemble / dim / lift ──
        'assemble': 'assemble 0.55s cubic-bezier(0.16, 1, 0.3, 1) both',
        'lift': 'lift 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
        'caret': 'caret 1.05s steps(1) infinite',
        'meter': 'meter 1.8s ease-in-out infinite',
        'live-pulse': 'livePulse 1.6s ease-in-out infinite',
        'sweep': 'sweep 2.4s cubic-bezier(0.65, 0, 0.35, 1) infinite',
      },
      transitionTimingFunction: {
        cockpit: 'cubic-bezier(0.16, 1, 0.3, 1)', // the assemble/lift easing
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(20px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        slideUpFade: {
          '0%': { transform: 'translateY(30px) translateX(-50%)', opacity: '0' },
          '100%': { transform: 'translateY(0) translateX(-50%)', opacity: '1' },
        },
        slideInRight: {
          '0%': { transform: 'translateX(100%)', opacity: '0' },
          '100%': { transform: 'translateX(0)', opacity: '1' },
        },
        slideOutRight: {
          '0%': { transform: 'translateX(0)', opacity: '1' },
          '100%': { transform: 'translateX(100%)', opacity: '0' },
        },
        shimmer: {
          '0%': { backgroundPosition: '200% 0' },
          '100%': { backgroundPosition: '-200% 0' },
        },
        scan: {
          '0%': { transform: 'translateY(-100%)' },
          '100%': { transform: 'translateY(100%)' },
        },
        'gradient-xy': {
          '0%, 100%': {
            'background-size': '400% 400%',
            'background-position': 'left center',
          },
          '50%': {
            'background-size': '200% 200%',
            'background-position': 'right center',
          },
        },
        // Cockpit panels snap into place from slightly below + scaled down.
        assemble: {
          '0%': { transform: 'translateY(14px) scale(0.96)', opacity: '0', filter: 'blur(6px)' },
          '100%': { transform: 'translateY(0) scale(1)', opacity: '1', filter: 'blur(0)' },
        },
        // A focused panel lifts forward while siblings dim (paired with opacity util).
        lift: {
          '0%': { transform: 'translateY(0) scale(1)' },
          '100%': { transform: 'translateY(-6px) scale(1.02)' },
        },
        caret: {
          '0%, 50%': { opacity: '1' },
          '51%, 100%': { opacity: '0' },
        },
        meter: {
          '0%, 100%': { transform: 'scaleY(0.35)' },
          '50%': { transform: 'scaleY(1)' },
        },
        livePulse: {
          '0%, 100%': { opacity: '1', boxShadow: '0 0 0 0 #FF3B3066' },
          '50%': { opacity: '0.85', boxShadow: '0 0 0 6px #FF3B3000' },
        },
        sweep: {
          '0%': { transform: 'translateX(-120%)' },
          '100%': { transform: 'translateX(120%)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;
