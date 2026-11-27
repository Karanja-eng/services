import { colors } from './tokens';

export const darkTheme = {
  name: 'dark',
  isDark: true,
  colors: colors.dark,
  cssVariables: {
    '--fundi-bg': colors.dark.bg,
    '--fundi-surface': colors.dark.surface,
    '--fundi-card': colors.dark.card,
    '--fundi-panel': colors.dark.panel,
    '--fundi-border': colors.dark.border,
    '--fundi-border-sub': colors.dark.borderSub,
    '--fundi-input-bg': colors.dark.inputBg,
    '--fundi-hover': colors.dark.hover,
    '--fundi-active': colors.dark.active,
    '--fundi-text-primary': colors.dark.textPrimary,
    '--fundi-text-secondary': colors.dark.textSecondary,
    '--fundi-text-muted': colors.dark.textMuted,
    '--fundi-accent': colors.dark.accent,
    '--fundi-accent-hover': colors.dark.accentHover,
    '--fundi-accent-text': colors.dark.accentText,
    '--fundi-success': colors.dark.success,
    '--fundi-warning': colors.dark.warning,
    '--fundi-danger': colors.dark.danger,
    '--fundi-info': colors.dark.info,
  }
};

export const lightTheme = {
  name: 'light',
  isDark: false,
  colors: colors.light,
  cssVariables: {
    '--fundi-bg': colors.light.bg,
    '--fundi-surface': colors.light.surface,
    '--fundi-card': colors.light.card,
    '--fundi-panel': colors.light.panel,
    '--fundi-border': colors.light.border,
    '--fundi-border-sub': colors.light.borderSub,
    '--fundi-input-bg': colors.light.inputBg,
    '--fundi-hover': colors.light.hover,
    '--fundi-active': colors.light.active,
    '--fundi-text-primary': colors.light.textPrimary,
    '--fundi-text-secondary': colors.light.textSecondary,
    '--fundi-text-muted': colors.light.textMuted,
    '--fundi-accent': colors.light.accent,
    '--fundi-accent-hover': colors.light.accentHover,
    '--fundi-accent-text': colors.light.accentText,
    '--fundi-success': colors.light.success,
    '--fundi-warning': colors.light.warning,
    '--fundi-danger': colors.light.danger,
    '--fundi-info': colors.light.info,
  }
};
