import React, { createContext, useContext, useEffect, useState } from 'react';
import { darkTheme, lightTheme } from './themes';

const ThemeContext = createContext({
  theme: darkTheme,
  isDark: true,
  toggleTheme: () => {},
  setThemeMode: () => {},
});

export const ThemeProvider = ({ children }) => {
  const [isDark, setIsDark] = useState(() => {
    // Default to dark theme for Fundi Studio
    const saved = localStorage.getItem('fundi_theme');
    if (saved !== null) {
      return saved === 'dark';
    }
    return true; // Default is Dark Navy theme
  });

  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    
    if (isDark) {
      root.classList.add('dark');
      body.classList.add('dark');
      root.classList.remove('light');
      localStorage.setItem('fundi_theme', 'dark');
      // Apply CSS variables
      Object.entries(darkTheme.cssVariables).forEach(([key, val]) => {
        root.style.setProperty(key, val);
      });
    } else {
      root.classList.remove('dark');
      body.classList.remove('dark');
      root.classList.add('light');
      localStorage.setItem('fundi_theme', 'light');
      // Apply CSS variables
      Object.entries(lightTheme.cssVariables).forEach(([key, val]) => {
        root.style.setProperty(key, val);
      });
    }
  }, [isDark]);

  const toggleTheme = () => setIsDark((prev) => !prev);
  const setThemeMode = (mode) => setIsDark(mode === 'dark');

  const theme = isDark ? darkTheme : lightTheme;

  return (
    <ThemeContext.Provider value={{ theme, isDark, toggleTheme, setThemeMode }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
export default ThemeProvider;
