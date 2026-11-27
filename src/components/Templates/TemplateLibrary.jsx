import React, { useRef, useState, useCallback, useEffect } from 'react';
import { Layers, ExternalLink, Maximize2, Minimize2, Box, Archive } from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import ParametricTemplatesPanel from './ParametricTemplatesPanel';

/**
 * Fundi Studio — Template Library Workspace
 *
 * Provides:
 * 1. Parametric Templates: generates real editable 2D (MLightCAD) & 3D (Open)
 *    engineering models from the backend detailing generators.
 * 2. Archive Browser: embeds template-library.html for static tender bundles.
 */
export const TemplateLibrary = ({ isDark = true }) => {
  const containerRef = useRef(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [tab, setTab] = useState('parametric'); // 'parametric' | 'archive'

  /* Resolve the iframe src with API_BASE from runtime configuration so both
   * desktop browsers and Android WebView point to the correct host backend. */
  const templateSrc = `${process.env.PUBLIC_URL || ''}/template-library.html?api_base=${encodeURIComponent(API_BASE)}`;

  const toggleExpand = useCallback(() => {
    if (!isExpanded) {
      const el = containerRef.current;
      if (el && el.requestFullscreen) {
        el.requestFullscreen().catch(() => setIsExpanded(true));
      } else {
        setIsExpanded(true);
      }
    } else {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      setIsExpanded(false);
    }
  }, [isExpanded]);

  /* Sync isExpanded when the user exits fullscreen via Escape or browser UI. */
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const expanded = isExpanded && !document.fullscreenElement;

  return (
    <div
      ref={containerRef}
      className={[
        'flex flex-col h-full w-full',
        isDark ? 'bg-[#070D1E] text-slate-100' : 'bg-gray-50 text-gray-900',
        expanded ? 'fixed inset-0 z-[200]' : '',
      ].join(' ')}
    >
      {/* Workspace header */}
      <div className={`flex items-center justify-between px-4 py-3 border-b shrink-0 ${
        isDark ? 'bg-[#0B132B] border-[#1E305C]' : 'bg-white border-gray-200'
      }`}>
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/20">
            <Layers size={20} />
          </div>
          <div>
            <h1 className="text-base font-bold">Engineering Template Library</h1>
            <p className="text-xs text-slate-400">
              Parametric CAD drawings, structural templates and standardized takeoff models
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-gray-200 dark:border-[#1E305C] overflow-hidden">
            <button
              type="button"
              onClick={() => setTab('parametric')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'parametric'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 dark:bg-[#162344] dark:text-slate-300'
              }`}
            >
              <Box size={13} />
              <span>Parametric CAD/BIM</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('archive')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'archive'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 dark:bg-[#162344] dark:text-slate-300'
              }`}
            >
              <Archive size={13} />
              <span>Archive Bundle</span>
            </button>
          </div>

          {/* CSS/Fullscreen API expand toggle — works in WebView too */}
          <button
            type="button"
            onClick={toggleExpand}
            aria-label={isExpanded ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-[#162344] dark:text-slate-200 dark:hover:bg-[#1E305C] transition-colors"
          >
            {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            <span className="hidden sm:inline">{isExpanded ? 'Exit fullscreen' : 'Fullscreen'}</span>
          </button>

          {/* Always works, including on Android */}
          <a
            href={templateSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-[#162344] dark:text-slate-200 dark:hover:bg-[#1E305C] transition-colors"
          >
            <ExternalLink size={14} />
            <span className="hidden sm:inline">Open in tab</span>
          </a>
        </div>
      </div>

      {tab === 'parametric' ? (
        <ParametricTemplatesPanel />
      ) : (
        <div className="flex-1 w-full relative min-h-0">
          <iframe
            src={templateSrc}
            title="Fundi Studio Template Library"
            className="absolute inset-0 w-full h-full border-none"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
            allow="fullscreen"
            allowFullScreen
          />
        </div>
      )}
    </div>
  );
};

export default TemplateLibrary;
