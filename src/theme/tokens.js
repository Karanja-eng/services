/**
 * Fundi Studio — Centralized Design Tokens
 * 
 * Official Brand Identity ("PRECISION AT SPEED. — DESIGN . ANALYSE . BUILD"):
 * - Brand symbol: White Hammer Head + Flowing Cyan-to-Electric-Blue S Ribbon
 * - Primary Background: Deep Navy (#061633 / #04112B)
 * - Primary Cyan: #08C8ED
 * - Electric Blue: #087BFF / #0645D8
 * - Muted Supporting Text: #AFC2DF
 * - Light Mode: Clean High-Contrast Technical Grey/White (#F8FAFC / #FFFFFF)
 */

export const colors = {
  // Brand
  brand: {
    navy: '#061633',
    deepNavy: '#04112B',
    surfaceNavy: '#0B1D3F',
    panelNavy: '#11254D',
    borderNavy: '#1A3466',
    white: '#FFFFFF',
    cyan: '#08C8ED',
    blue: '#087BFF',
    blueDeep: '#0645D8',
    muted: '#AFC2DF',
    cyanGlow: 'rgba(8, 200, 237, 0.25)',
    cyanMuted: 'rgba(8, 200, 237, 0.12)',
    yellow: '#F59E0B',
    yellowHover: '#D97706',
    yellowGlow: 'rgba(245, 158, 11, 0.25)',
    yellowMuted: 'rgba(245, 158, 11, 0.12)',
  },
  // Dark theme semantic surfaces
  dark: {
    bg: '#070D1E',
    surface: '#0B132B',
    card: '#111C38',
    panel: '#162344',
    border: '#1E305C',
    borderSub: '#152244',
    inputBg: '#0D1730',
    hover: '#1A2950',
    active: '#203362',
    textPrimary: '#F8FAFC',
    textSecondary: '#94A3B8',
    textMuted: '#64748B',
    accent: '#F59E0B',
    accentHover: '#FBBF24',
    accentText: '#000000',
    success: '#10B981',
    warning: '#F59E0B',
    danger: '#EF4444',
    info: '#38BDF8',
  },
  // Light theme semantic surfaces
  light: {
    bg: '#F8FAFC',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    panel: '#F1F5F9',
    border: '#E2E8F0',
    borderSub: '#CBD5E1',
    inputBg: '#FFFFFF',
    hover: '#F1F5F9',
    active: '#E2E8F0',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',
    accent: '#D97706',
    accentHover: '#B45309',
    accentText: '#FFFFFF',
    success: '#059669',
    warning: '#D97706',
    danger: '#DC2626',
    info: '#0284C7',
  }
};

export const typography = {
  fontSans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  fontMono: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
};

export const touchTargets = {
  minHeightMobile: '44px',
  minHeightDesktop: '40px',
  iconButtonSize: '44px',
};

export const tokens = {
  bgBase:       '#070A0F',
  bgSurface:    '#0F1117',
  bgElevated:   '#161B27',
  bgCanvas:     '#0A0D14',
  borderSubtle: 'rgba(255,255,255,0.07)',
  borderActive: 'rgba(59,130,246,0.5)',
  accentBlue:   '#3B82F6',
  accentGlow:   'rgba(59,130,246,0.25)',
  textPrimary:  '#F0F2F8',
  textMuted:    '#5A6080',
  textLabel:    '#3B82F6',
  statusAmber:  '#F59E0B',
  statusGreen:  '#22C55E',
  colorColumn:  '#F97316',
  colorBeam:    '#3B82F6',
  colorSlab:    '#A855F7',
  colorWall:    '#22C55E',
  fontSans:     'Inter',
  fontMono:     'JetBrains Mono',
};
