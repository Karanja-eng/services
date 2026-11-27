/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class", // Must be 'class', not 'media'
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Fundi brand custom colors — dark theme navy + amber accent
        "fundi-bg":           "#070D1E", // deep navy page background
        "fundi-surface":      "#0B132B", // navy surface / sidebar
        "fundi-card":         "#111C38", // card background
        "fundi-panel":        "#162344", // secondary panel
        "fundi-border":       "#1E305C", // navy border
        "fundi-accent":       "#2563EB", // Fundi Blue primary accent
        "fundi-accent-hover": "#1D4ED8", // Fundi Blue hover
      },
      keyframes: {
        hit: {
          '0%': { transform: 'rotate(0deg)' },
          '30%': { transform: 'rotate(-30deg)' },
          '60%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(0deg)' },
        }
      },
      animation: {
        hit: 'hit 0.6s infinite',
      }
    },
  },
  plugins: [],
};
