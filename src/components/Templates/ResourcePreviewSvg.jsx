import React from 'react';

/**
 * Crisp technical SVG previews for Engineering Library cards and detail views.
 * Never uses stock photography; gives each resource type a distinct schematic.
 */
export default function ResourcePreviewSvg({ kind = 'frame', className = 'w-full h-28' }) {
  const stroke = '#2563eb';
  const muted = '#64748b';

  switch (kind) {
    case 'beam':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <rect x="20" y="34" width="180" height="28" fill="none" stroke={stroke} strokeWidth="2" />
          <line x1="20" y1="40" x2="200" y2="40" stroke={muted} strokeWidth="1.2" strokeDasharray="4 2" />
          <line x1="20" y1="56" x2="200" y2="56" stroke={stroke} strokeWidth="1.5" />
          {[35, 55, 75, 110, 145, 165, 185].map((x) => (
            <line key={x} x1={x} y1="34" x2={x} y2="62" stroke={muted} strokeWidth="1" />
          ))}
          <polygon points="24,62 18,74 30,74" fill="none" stroke={stroke} strokeWidth="1.5" />
          <polygon points="196,62 190,74 202,74" fill="none" stroke={stroke} strokeWidth="1.5" />
        </svg>
      );
    case 'column':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <rect x="85" y="14" width="50" height="72" fill="none" stroke={stroke} strokeWidth="2" />
          <line x1="93" y1="14" x2="93" y2="86" stroke={stroke} strokeWidth="1.4" />
          <line x1="127" y1="14" x2="127" y2="86" stroke={stroke} strokeWidth="1.4" />
          {[24, 38, 52, 66, 78].map((y) => (
            <line key={y} x1="85" y1={y} x2="135" y2={y} stroke={muted} strokeWidth="1" />
          ))}
        </svg>
      );
    case 'slab':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <polygon points="45,25 185,25 165,75 25,75" fill="none" stroke={stroke} strokeWidth="2" />
          <line x1="65" y1="25" x2="45" y2="75" stroke={muted} strokeWidth="1" strokeDasharray="3 2" />
          <line x1="115" y1="25" x2="95" y2="75" stroke={muted} strokeWidth="1" strokeDasharray="3 2" />
          <line x1="155" y1="25" x2="135" y2="75" stroke={muted} strokeWidth="1" strokeDasharray="3 2" />
          <line x1="35" y1="50" x2="175" y2="50" stroke={muted} strokeWidth="1" strokeDasharray="3 2" />
        </svg>
      );
    case 'footing':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <rect x="96" y="14" width="28" height="42" fill="none" stroke={stroke} strokeWidth="2" />
          <rect x="50" y="56" width="120" height="24" fill="none" stroke={stroke} strokeWidth="2" />
          <line x1="56" y1="73" x2="164" y2="73" stroke={muted} strokeWidth="1.4" />
          <line x1="30" y1="84" x2="190" y2="84" stroke={muted} strokeWidth="1" strokeDasharray="4 3" />
        </svg>
      );
    case 'steel':
    case 'truss':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <polygon points="25,74 110,20 195,74" fill="none" stroke={stroke} strokeWidth="2" />
          <line x1="110" y1="20" x2="110" y2="74" stroke={stroke} strokeWidth="1.5" />
          <line x1="67" y1="47" x2="67" y2="74" stroke={muted} strokeWidth="1.2" />
          <line x1="153" y1="47" x2="153" y2="74" stroke={muted} strokeWidth="1.2" />
          <line x1="67" y1="47" x2="110" y2="74" stroke={muted} strokeWidth="1.2" />
          <line x1="153" y1="47" x2="110" y2="74" stroke={muted} strokeWidth="1.2" />
        </svg>
      );
    case 'cad':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <rect x="28" y="16" width="164" height="68" fill="none" stroke={muted} strokeWidth="1.2" />
          <rect x="38" y="24" width="90" height="52" fill="none" stroke={stroke} strokeWidth="1.8" />
          <rect x="128" y="24" width="54" height="52" fill="none" stroke={stroke} strokeWidth="1.8" />
          <path d="M 80 76 A 18 18 0 0 1 98 58 L 98 76" fill="none" stroke={muted} strokeWidth="1.1" />
        </svg>
      );
    case 'boq':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <rect x="30" y="16" width="160" height="68" rx="3" fill="none" stroke={stroke} strokeWidth="1.8" />
          <line x1="30" y1="32" x2="190" y2="32" stroke={stroke} strokeWidth="1.5" />
          <line x1="65" y1="16" x2="65" y2="84" stroke={muted} strokeWidth="1" />
          <line x1="145" y1="16" x2="145" y2="84" stroke={muted} strokeWidth="1" />
          <line x1="30" y1="49" x2="190" y2="49" stroke={muted} strokeWidth="1" />
          <line x1="30" y1="66" x2="190" y2="66" stroke={muted} strokeWidth="1" />
        </svg>
      );
    case 'bim':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <polygon points="110,14 168,36 168,74 110,90 52,74 52,36" fill="none" stroke={stroke} strokeWidth="1.8" />
          <polyline points="52,36 110,54 168,36" fill="none" stroke={stroke} strokeWidth="1.5" />
          <line x1="110" y1="54" x2="110" y2="90" stroke={stroke} strokeWidth="1.5" />
          <polyline points="52,55 110,72 168,55" fill="none" stroke={muted} strokeWidth="1.1" strokeDasharray="3 2" />
        </svg>
      );
    case 'survey':
    case 'road':
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <polyline points="26,76 74,34 134,54 192,22" fill="none" stroke={stroke} strokeWidth="2" />
          {[
            [26, 76],
            [74, 34],
            [134, 54],
            [192, 22],
          ].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="4" fill="#ffffff" stroke={stroke} strokeWidth="2" />
          ))}
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 220 100" className={className} aria-hidden="true">
          <rect x="44" y="20" width="132" height="62" fill="none" stroke={stroke} strokeWidth="1.8" />
          <line x1="44" y1="50" x2="176" y2="50" stroke={stroke} strokeWidth="1.5" />
          <line x1="110" y1="20" x2="110" y2="82" stroke={stroke} strokeWidth="1.5" />
          <line x1="32" y1="82" x2="188" y2="82" stroke={muted} strokeWidth="1.4" />
        </svg>
      );
  }
}
