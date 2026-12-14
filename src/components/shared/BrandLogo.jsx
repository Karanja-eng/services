import React from 'react';
import symbolSvg from '../../assets/branding/fundi-studio-symbol.svg';
import symbolBadgeSvg from '../../assets/branding/fundi-studio-symbol-badge.svg';
import symbolMonoSvg from '../../assets/branding/fundi-studio-symbol-mono.svg';
import symbolMonoDarkSvg from '../../assets/branding/fundi-studio-symbol-mono-dark.svg';
import fullLogoSvg from '../../assets/branding/fundi-studio-logo-full.svg';

/**
 * Canonical Fundi Studio brand mark & lockup.
 *
 * Variants:
 * - 'symbol': Navy-badged hammer + S symbol (works on both light and dark UI chrome)
 * - 'symbol-raw': Transparent-background hammer + S symbol (for dark navy surfaces)
 * - 'mono': Single-color symbol (white on dark, navy on light)
 * - 'lockup': Symbol badge + "Fundi Studio" wordmark (+ optional tagline)
 * - 'full': Complete vertical brand card SVG (symbol, wordmark, PRECISION AT SPEED., DESIGN • ANALYSE • BUILD)
 */
export default function BrandLogo({
  variant = 'lockup',
  size = 24,
  showTagline = false,
  showWordmark = true,
  isDark = false,
  className = '',
}) {
  if (variant === 'full') {
    return (
      <img
        src={fullLogoSvg}
        alt="Fundi Studio — Precision at Speed. Design · Analyse · Build"
        className={`select-none object-contain ${className}`}
        style={{ width: size, height: 'auto' }}
        draggable={false}
      />
    );
  }

  if (variant === 'symbol' || variant === 'symbol-raw' || variant === 'mono') {
    const src =
      variant === 'symbol-raw'
        ? symbolSvg
        : variant === 'mono'
        ? isDark
          ? symbolMonoSvg
          : symbolMonoDarkSvg
        : symbolBadgeSvg;

    return (
      <img
        src={src}
        alt="Fundi Studio"
        width={size}
        height={size}
        className={`shrink-0 select-none object-contain ${className}`}
        style={{ width: size, height: size }}
        draggable={false}
      />
    );
  }

  return (
    <span className={`inline-flex items-center gap-2 select-none ${className}`}>
      <img
        src={symbolBadgeSvg}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        className="shrink-0 rounded-md object-contain shadow-sm"
        style={{ width: size, height: size }}
        draggable={false}
      />
      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span className="font-extrabold tracking-tight text-sm sm:text-[15px]">
            <span className="text-[#061633] dark:text-white">Fundi </span>
            <span className="text-[#0891B2] dark:text-[#08C8ED]">Studio</span>
          </span>
          {showTagline && (
            <span className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500 dark:text-[#AFC2DF]">
              PRECISION AT SPEED<span className="text-[#08C8ED]">.</span>
            </span>
          )}
        </span>
      )}
    </span>
  );
}
