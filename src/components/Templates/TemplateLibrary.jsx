import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  Bookmark,
  Clock,
  ExternalLink,
  Layers,
  Maximize2,
  Minimize2,
  Play,
  Search,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { fetchGenerators } from '../interop/cadIfcApi';
import UnifiedCadBimPanel from '../interop/UnifiedCadBimPanel';
import ResourcePreviewSvg from './ResourcePreviewSvg';
import {
  DISCIPLINES,
  RESOURCE_TYPES,
  STARTER_RESOURCES,
  mergeBackendGenerators,
} from './libraryCatalogue';
import {
  loadCachedGenerators,
  loadRecentEntries,
  loadSavedIds,
  recordRecentResource,
  saveCachedGenerators,
  toggleSavedId,
  writeWorkspaceHandoff,
} from './libraryStorage';

/**
 * Fundi Studio — Engineering Resource Library (`/templates`)
 *
 * Offline-first, multi-discipline resource discovery & configuration layer.
 * Routes every selected resource directly into its real engineering workspace.
 */
export const TemplateLibrary = ({ isDark = true }) => {
  const navigate = useNavigate();
  const containerRef = useRef(null);

  const [tab, setTab] = useState('library'); // 'library' | 'archive'
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  // Catalogue state (local starter manifest + cached backend generators)
  const [backendGenerators, setBackendGenerators] = useState(loadCachedGenerators);
  const [syncState, setSyncState] = useState('idle'); // 'idle' | 'syncing' | 'synced' | 'offline'

  // Filters
  const [query, setQuery] = useState('');
  const [discipline, setDiscipline] = useState('all');
  const [resourceType, setResourceType] = useState('all');
  const [collectionView, setCollectionView] = useState('all'); // 'all' | 'saved' | 'recent'

  // Saved & Recent persistence
  const [savedIds, setSavedIds] = useState(loadSavedIds);
  const [recentEntries, setRecentEntries] = useState(loadRecentEntries);

  // Detail & configuration drawer/modal
  const [selectedResourceId, setSelectedResourceId] = useState(null);
  const [config, setConfig] = useState({});
  const [inlineGenCount, setInlineGenCount] = useState(0);

  const templateSrc = `${process.env.PUBLIC_URL || ''}/template-library.html?api_base=${encodeURIComponent(API_BASE)}`;

  // Monitor browser online/offline state
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Stale-while-revalidate catalogue sync
  useEffect(() => {
    let cancelled = false;
    async function syncCatalogue() {
      setSyncState('syncing');
      try {
        const data = await fetchGenerators();
        const list = data?.generators || [];
        if (!cancelled && list.length > 0) {
          setBackendGenerators(list);
          saveCachedGenerators(list);
          setSyncState('synced');
        } else if (!cancelled) {
          setSyncState('offline');
        }
      } catch {
        if (!cancelled) setSyncState('offline');
      }
    }
    syncCatalogue();
    return () => { cancelled = true; };
  }, [isOnline]);

  const resources = useMemo(
    () => mergeBackendGenerators(STARTER_RESOURCES, backendGenerators),
    [backendGenerators]
  );

  const recentIdSet = useMemo(
    () => new Set(recentEntries.map((e) => e.id)),
    [recentEntries]
  );

  const filteredResources = useMemo(() => {
    const q = query.trim().toLowerCase();
    return resources.filter((res) => {
      if (collectionView === 'saved' && !savedIds.includes(res.id)) return false;
      if (collectionView === 'recent' && !recentIdSet.has(res.id)) return false;
      if (discipline !== 'all' && res.discipline !== discipline) return false;
      if (resourceType !== 'all' && res.resourceType !== resourceType) return false;
      if (!q) return true;
      return (
        res.name.toLowerCase().includes(q) ||
        res.description.toLowerCase().includes(q) ||
        res.destinationLabel.toLowerCase().includes(q)
      );
    });
  }, [resources, collectionView, savedIds, recentIdSet, discipline, resourceType, query]);

  const selectedResource = useMemo(
    () => resources.find((r) => r.id === selectedResourceId) || null,
    [resources, selectedResourceId]
  );

  useEffect(() => {
    if (!selectedResource) return;
    const defaults = {};
    for (const p of selectedResource.parameters || []) {
      if (p.default !== undefined) defaults[p.name] = p.default;
    }
    setConfig(defaults);
    setInlineGenCount(0);
  }, [selectedResource]);

  const handleToggleSave = (id, e) => {
    if (e) e.stopPropagation();
    setSavedIds(toggleSavedId(id));
  };

  const handleOpenWorkspace = (resource) => {
    if (!resource || !resource.route) return;
    setRecentEntries(recordRecentResource(resource.id, config));
    writeWorkspaceHandoff(resource, config);
    navigate(resource.route, {
      state: {
        ...(resource.routeState || {}),
        libraryResource: resource,
        config,
      },
    });
  };

  const toggleExpand = useCallback(() => {
    if (!isExpanded) {
      const el = containerRef.current;
      if (el && el.requestFullscreen) {
        el.requestFullscreen().catch(() => setIsExpanded(true));
      } else {
        setIsExpanded(true);
      }
    } else {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setIsExpanded(false);
    }
  }, [isExpanded]);

  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement) setIsExpanded(false);
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const expanded = isExpanded && !document.fullscreenElement;
  const disciplineLabel = (id) => DISCIPLINES.find((d) => d.id === id)?.label || id;
  const typeLabel = (id) => RESOURCE_TYPES.find((t) => t.id === id)?.label || id;

  return (
    <div
      ref={containerRef}
      className={[
        'flex flex-col h-full w-full min-w-0 overflow-hidden',
        isDark ? 'bg-[#070D1E] text-slate-100' : 'bg-gray-50 text-gray-900',
        expanded ? 'fixed inset-0 z-[200]' : '',
      ].join(' ')}
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-3 border-b border-gray-200 dark:border-[#1E305C] bg-white dark:bg-[#0B132B] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
            <Layers size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold truncate">Engineering Resource Library</h1>
            <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate hidden sm:block">
              Multi-discipline parametric models, CAD sheets, BOQ packages & BIM/IFC workspaces
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Online / Offline badge */}
          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-semibold border ${
              isOnline && syncState !== 'offline'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                : 'border-slate-400/30 bg-slate-500/10 text-slate-600 dark:text-slate-300'
            }`}
          >
            {isOnline && syncState !== 'offline' ? <Wifi size={11} /> : <WifiOff size={11} />}
            <span>{isOnline && syncState !== 'offline' ? 'Online' : 'Offline Ready'}</span>
          </span>

          <div className="flex rounded-lg border border-gray-200 dark:border-[#1E305C] overflow-hidden">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${
                tab === 'library' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 dark:bg-[#162344] dark:text-slate-300'
              }`}
            >
              <Layers size={13} /> <span>Library</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('archive')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${
                tab === 'archive' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 dark:bg-[#162344] dark:text-slate-300'
              }`}
            >
              <Archive size={13} /> <span className="hidden sm:inline">Archive</span>
            </button>
          </div>

          <button
            type="button"
            onClick={toggleExpand}
            aria-label={isExpanded ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-[#162344] dark:text-slate-200"
          >
            {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>

      {tab === 'archive' ? (
        <div className="flex-1 w-full relative min-h-0">
          <iframe
            src={templateSrc}
            title="Fundi Studio Template Archive"
            className="absolute inset-0 w-full h-full border-none"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Search + Collection + Filters Bar */}
          <div className="px-3 sm:px-5 py-2.5 border-b border-gray-200 dark:border-[#1E305C] bg-white/80 dark:bg-[#0B132B]/70 space-y-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search beams, CAD sheets, BOQ, IFC, surveying…"
                  className="w-full h-8 pl-8 pr-3 rounded-md border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#111C38] text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center gap-1">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'saved', label: `Saved (${savedIds.length})`, icon: Bookmark },
                  { id: 'recent', label: `Recent (${recentEntries.length})`, icon: Clock },
                ].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCollectionView(c.id)}
                    className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-xs font-medium border ${
                      collectionView === c.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-gray-300 dark:border-[#1E305C] text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-[#111C38]'
                    }`}
                  >
                    {c.icon && <c.icon size={12} />}
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>

              <select
                value={resourceType}
                onChange={(e) => setResourceType(e.target.value)}
                aria-label="Filter by resource type"
                className="h-8 rounded-md border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#111C38] px-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {RESOURCE_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>

            {/* Horizontally scrollable Discipline Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {DISCIPLINES.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDiscipline(d.id)}
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    discipline === d.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-[#111C38] dark:text-slate-300 dark:hover:bg-[#1E305C]'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {/* Main Grid + Optional Side Detail Panel */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3 sm:p-5 pb-24 md:pb-6">
              {filteredResources.length === 0 ? (
                <div className="py-16 text-center text-xs text-gray-500 dark:text-slate-400">
                  No engineering resources match the current filters.
                </div>
              ) : (
                <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                  {filteredResources.map((res) => {
                    const isSaved = savedIds.includes(res.id);
                    const isSelected = selectedResourceId === res.id;
                    return (
                      <div
                        key={res.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedResourceId(res.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedResourceId(res.id); }}
                        className={`group flex flex-col rounded-lg border bg-white dark:bg-[#0B132B] transition-all cursor-pointer overflow-hidden ${
                          isSelected
                            ? 'border-blue-600 ring-2 ring-blue-500/30'
                            : 'border-gray-200 dark:border-[#1E305C] hover:border-blue-400'
                        }`}
                      >
                        <div className="relative bg-gray-50 dark:bg-[#111C38]/70 border-b border-gray-100 dark:border-[#1E305C] p-2">
                          <ResourcePreviewSvg kind={res.previewKind} className="w-full h-24" />
                          <button
                            type="button"
                            onClick={(e) => handleToggleSave(res.id, e)}
                            aria-label={isSaved ? 'Remove from saved' : 'Save resource'}
                            className={`absolute top-2 right-2 p-1.5 rounded-md border ${
                              isSaved
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white/90 dark:bg-[#0B132B]/90 text-gray-500 border-gray-200 dark:border-[#1E305C] hover:text-blue-600'
                            }`}
                          >
                            <Bookmark size={12} fill={isSaved ? 'currentColor' : 'none'} />
                          </button>
                        </div>

                        <div className="flex-1 flex flex-col p-3 gap-1.5">
                          <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                            <span className="truncate">{disciplineLabel(res.discipline)}</span>
                            <span className="shrink-0 text-gray-400 dark:text-slate-500">{typeLabel(res.resourceType)}</span>
                          </div>
                          <h3 className="text-xs sm:text-sm font-semibold text-gray-900 dark:text-white line-clamp-1">
                            {res.name}
                          </h3>
                          <p className="text-[11px] text-gray-500 dark:text-slate-400 line-clamp-2 flex-1">
                            {res.description}
                          </p>
                          <div className="pt-2 flex items-center justify-between gap-2 border-t border-gray-100 dark:border-[#1E305C] text-[10px]">
                            <span className={res.offlineCapable ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-400'}>
                              {res.offlineCapable ? 'Offline Ready' : 'Requires Backend'}
                            </span>
                            <span className="text-blue-600 dark:text-blue-400 font-semibold group-hover:underline">
                              {res.destinationLabel} →
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Resource Detail & Configuration Drawer (Desktop side panel / Mobile full-screen overlay) */}
            {selectedResource && (
              <aside className="fixed inset-0 z-50 lg:static lg:z-auto lg:w-96 shrink-0 bg-white dark:bg-[#0B132B] border-l border-gray-200 dark:border-[#1E305C] flex flex-col overflow-y-auto">
                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-[#111C38]/50">
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                      {disciplineLabel(selectedResource.discipline)} · {typeLabel(selectedResource.resourceType)}
                    </div>
                    <h2 className="text-sm font-bold truncate">{selectedResource.name}</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedResourceId(null)}
                    className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-white"
                    aria-label="Close detail view"
                  >
                    <X size={16} />
                  </button>
                </div>

                <div className="p-4 space-y-4 flex-1 pb-24 lg:pb-4">
                  <div className="rounded-lg border border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-[#111C38]/60 p-3">
                    <ResourcePreviewSvg kind={selectedResource.previewKind} className="w-full h-32" />
                  </div>

                  <p className="text-xs text-gray-600 dark:text-slate-300 leading-relaxed">
                    {selectedResource.description}
                  </p>

                  {selectedResource.included?.length > 0 && (
                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-1.5">
                        Included Capabilities
                      </h4>
                      <ul className="space-y-1 text-xs text-gray-700 dark:text-slate-300">
                        {selectedResource.included.map((item) => (
                          <li key={item} className="flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 rounded-full bg-blue-600 shrink-0" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {selectedResource.parameters?.length > 0 && (
                    <div className="space-y-2.5 pt-2 border-t border-gray-200 dark:border-[#1E305C]">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400">
                        Parameters
                      </h4>
                      {selectedResource.parameters.map((p) => (
                        <div key={p.name}>
                          <label className="block text-[11px] font-medium text-gray-700 dark:text-slate-300 mb-1">
                            {p.label} {p.unit ? <span className="text-gray-400">({p.unit})</span> : null}
                          </label>
                          {p.type === 'select' ? (
                            <select
                              value={config[p.name] ?? p.default ?? ''}
                              onChange={(e) => setConfig((prev) => ({ ...prev, [p.name]: e.target.value }))}
                              className="w-full h-8 rounded border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#111C38] px-2 text-xs"
                            >
                              {(p.options || []).map((opt) => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="number"
                              step={p.type === 'int' ? '1' : '0.1'}
                              min={p.min}
                              max={p.max}
                              value={config[p.name] ?? p.default ?? ''}
                              onChange={(e) =>
                                setConfig((prev) => ({
                                  ...prev,
                                  [p.name]: e.target.value === '' ? '' : Number(e.target.value),
                                }))
                              }
                              className="w-full h-8 rounded border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#111C38] px-2 text-xs font-mono"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {!selectedResource.offlineCapable && !isOnline && (
                    <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-700 dark:text-amber-300">
                      This resource requires an active backend connection to generate its model.
                    </div>
                  )}

                  <div className="space-y-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleOpenWorkspace(selectedResource)}
                      className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
                    >
                      <ExternalLink size={14} />
                      <span>Configure & Open in {selectedResource.destinationLabel}</span>
                    </button>

                    {selectedResource.supportsInlineGenerate && selectedResource.generatorKey && isOnline && (
                      <button
                        type="button"
                        onClick={() => setInlineGenCount((c) => c + 1)}
                        className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-gray-300 dark:border-[#1E305C] text-xs font-semibold hover:bg-gray-100 dark:hover:bg-[#111C38]"
                      >
                        <Play size={13} />
                        <span>Quick 3D/DXF Preview</span>
                      </button>
                    )}
                  </div>

                  {inlineGenCount > 0 && selectedResource.generatorKey && (
                    <div className="h-64 rounded-lg overflow-hidden border border-gray-200 dark:border-[#1E305C]">
                      <UnifiedCadBimPanel
                        key={`${selectedResource.generatorKey}-${inlineGenCount}`}
                        generator={selectedResource.generatorKey}
                        params={config}
                        autoGenerate
                        defaultView="3d"
                        title={selectedResource.name}
                      />
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default TemplateLibrary;
