import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#F6F7F9",
        card: "#FFFFFF",
        ink: { DEFAULT: "#17202F", soft: "#4A5568", faint: "#7A8599" },
        rule: "#D8DDE6",
        mark: "#FFE58A", // highlighter: the evidence an answer rests on
        verified: "#17785C",
        caution: { DEFAULT: "#8A5200", bg: "#FFF3DC" },
        danger: "#B3261E",
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
        serif: ['"Iowan Old Style"', '"Palatino Linotype"', 'Palatino', 'Georgia', 'serif'],
      },
    },
  },
  plugins: [],
} satisfies Config;
