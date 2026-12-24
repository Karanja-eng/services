import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  Bookmark,
  Clock,
  ExternalLink,
  FileCode2,
  Layers,
  Maximize2,
  Minimize2,
  Play,
  Search,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { tokens, colors } from '../../theme/tokens';
import { fetchGenerators } from '../interop/cadIfcApi';
import UnifiedCadBimPanel from '../interop/UnifiedCadBimPanel';
import { getViewportHost } from '../../bim/ViewportHost';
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

const Universal2D = lazy(() => import('../universal2d/Universal2D'));
const BIM3DViewport = lazy(() => import('../bim_studio/BIM3DViewport'));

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
  const [searchFocused, setSearchFocused] = useState(false);
  const [importedTemplate, setImportedTemplate] = useState(null); // { name, kind: '2d' | '3d', data: ArrayBuffer }
  const importInputRef = useRef(null);

  const handleImportTemplateFile = async (file) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const buf = await file.arrayBuffer();
    if (ext === 'ifc') {
      setImportedTemplate({ name: file.name, kind: '3d', data: buf });
      try {
        await getViewportHost().viewer.loadIfcBytes(new Uint8Array(buf), file.name);
        getViewportHost().invalidate();
      } catch {}
    } else if (ext === 'dxf' || ext === 'dwg') {
      setImportedTemplate({ name: file.name, kind: '2d', data: buf });
    }
  };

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
  const theme = useMemo(
    () =>
      isDark
        ? tokens
        : {
            ...tokens,
            bgBase: colors.light.bg,
            bgSurface: colors.light.surface,
            bgElevated: colors.light.panel,
            bgCanvas: '#F1F5F9',
            borderSubtle: colors.light.border,
            borderActive: 'rgba(59,130,246,0.6)',
            textPrimary: colors.light.textPrimary,
            textMuted: colors.light.textSecondary,
            textLabel: '#2563EB',
          },
    [isDark]
  );
  const disciplineLabel = (id) => DISCIPLINES.find((d) => d.id === id)?.label || id;
  const typeLabel = (id) => RESOURCE_TYPES.find((t) => t.id === id)?.label || id;

  return (
    <div
      ref={containerRef}
      style={{
        backgroundColor: theme.bgBase,
        color: theme.textPrimary,
        fontFamily: theme.fontSans,
      }}
      className={[
        'flex flex-col h-full w-full min-w-0 overflow-hidden',
        expanded ? 'fixed inset-0 z-[200]' : '',
      ].join(' ')}
    >
      {/* Header */}
      <header
        style={{
          background: theme.bgBase,
          borderBottom: '1px solid rgba(255,255,255,0.05)',
        }}
        className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-3 shrink-0"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div style={{ color: theme.textMuted }} className="shrink-0">
            <Layers size={20} />
          </div>
          <div className="min-w-0">
            <h1
              style={{
                fontSize: 16,
                fontWeight: 600,
                color: theme.textPrimary,
                fontFamily: theme.fontSans,
              }}
              className="truncate"
            >
              Engineering Resource Library
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".dxf,.dwg,.ifc"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleImportTemplateFile(f);
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            style={{ background: theme.accentBlue, color: '#FFFFFF', borderRadius: 6 }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold"
            data-testid="import-template-btn"
          >
            <Upload size={13} />
            <span>Import template</span>
          </button>

          {/* Online / Offline badge */}
          <span
            style={{
              color: isOnline && syncState !== 'offline' ? theme.statusGreen : theme.textMuted,
              fontSize: 11,
            }}
            className="inline-flex items-center gap-1.5 px-2 py-1"
          >
            {isOnline && syncState !== 'offline' ? <Wifi size={12} /> : <WifiOff size={12} />}
            <span>{isOnline && syncState !== 'offline' ? 'Online' : 'Offline Ready'}</span>
          </span>

          <div
            style={{ border: `1px solid ${theme.borderSubtle}`, borderRadius: 6 }}
            className="flex overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setTab('library')}
              style={{
                background: tab === 'library' ? theme.accentBlue : theme.bgElevated,
                color: tab === 'library' ? '#FFFFFF' : theme.textMuted,
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium"
            >
              <Layers size={13} /> <span>Library</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('archive')}
              style={{
                background: tab === 'archive' ? theme.accentBlue : theme.bgElevated,
                color: tab === 'archive' ? '#FFFFFF' : theme.textMuted,
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium"
            >
              <Archive size={13} /> <span className="hidden sm:inline">Archive</span>
            </button>
          </div>

          <button
            type="button"
            onClick={toggleExpand}
            aria-label={isExpanded ? 'Exit fullscreen' : 'Enter fullscreen'}
            style={{ color: theme.textMuted }}
            className="hidden sm:inline-flex items-center justify-center p-1.5"
          >
            {isExpanded ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
          </button>
        </div>
      </header>

      {importedTemplate ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="template-imported-viewer">
          <div
            style={{ background: theme.bgBase, borderBottom: `1px solid ${theme.borderSubtle}` }}
            className="flex items-center justify-between px-4 py-2 text-xs"
          >
            <span className="font-semibold">
              Imported Template: {importedTemplate.name} ({importedTemplate.kind === '2d' ? 'Universal 2D' : '3D Viewer'})
            </span>
            <button
              type="button"
              onClick={() => setImportedTemplate(null)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold bg-slate-700 text-white hover:bg-slate-600"
            >
              <X size={13} /> Close
            </button>
          </div>
          <div className="relative flex-1 min-h-0">
            <Suspense fallback={<div className="flex h-full items-center justify-center text-xs">Loading viewer…</div>}>
              {importedTemplate.kind === '2d' ? (
                <Universal2D file={{ name: importedTemplate.name, data: importedTemplate.data }} isDark={isDark} />
              ) : (
                <BIM3DViewport isDark={isDark} />
              )}
            </Suspense>
          </div>
        </div>
      ) : tab === 'archive' ? (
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
          <div
            style={{
              background: theme.bgBase,
              borderBottom: '1px solid rgba(255,255,255,0.05)',
            }}
            className="px-3 sm:px-5 py-2.5 space-y-2.5 shrink-0"
          >
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[180px]">
                <Search
                  size={14}
                  style={{ color: theme.textMuted }}
                  className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  placeholder="Search beams, CAD sheets, BOQ, IFC, surveying…"
                  style={{
                    background: theme.bgElevated,
                    border: `1px solid ${searchFocused ? theme.borderActive : theme.borderSubtle}`,
                    borderRadius: 8,
                    color: theme.textPrimary,
                    boxShadow: searchFocused ? `0 0 10px ${theme.accentGlow}` : 'none',
                  }}
                  className="w-full h-8 pl-8 pr-3 text-xs focus:outline-none placeholder:text-gray-400 dark:placeholder:text-slate-500"
                />
              </div>

              {/* Section Tabs (All / Saved / Recent) — underline only */}
              <div className="flex items-center gap-4">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'saved', label: `Saved (${savedIds.length})` },
                  { id: 'recent', label: `Recent (${recentEntries.length})` },
                ].map((c) => {
                  const active = collectionView === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCollectionView(c.id)}
                      style={{
                        borderBottom: active ? `2px solid ${theme.accentBlue}` : '2px solid transparent',
                        color: active ? theme.textPrimary : theme.textMuted,
                        fontSize: 13,
                        fontWeight: active ? 500 : 400,
                        background: 'transparent',
                      }}
                      className="h-8 px-1"
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>

              {/* All Types Dropdown */}
              <select
                value={resourceType}
                onChange={(e) => setResourceType(e.target.value)}
                aria-label="Filter by resource type"
                style={{
                  background: theme.bgElevated,
                  border: `1px solid ${theme.borderSubtle}`,
                  borderRadius: 8,
                  color: theme.textMuted,
                  fontSize: 13,
                }}
                className="h-8 px-2.5 focus:outline-none"
              >
                {RESOURCE_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>

            {/* Filter Chips — borderRadius 6 (NOT pill shaped) */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {DISCIPLINES.map((d) => {
                const active = discipline === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDiscipline(d.id)}
                    style={{
                      borderRadius: 6,
                      background: active ? 'rgba(59,130,246,0.15)' : 'transparent',
                      border: active ? '1px solid rgba(59,130,246,0.5)' : '1px solid rgba(255,255,255,0.1)',
                      color: active ? theme.accentBlue : theme.textMuted,
                      boxShadow: active ? '0 0 10px rgba(59,130,246,0.2)' : 'none',
                    }}
                    className="shrink-0 px-2.5 py-1 text-[11px] font-medium"
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main Grid + Optional Side Detail Panel */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3 sm:p-5 pb-24 md:pb-6">
              {filteredResources.length === 0 ? (
                <div style={{ color: theme.textMuted }} className="py-16 text-center text-xs">
                  No engineering resources match the current filters.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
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
                        style={{
                          background: theme.bgSurface,
                          border: `1px solid ${isSelected ? theme.borderActive : theme.borderSubtle}`,
                          borderRadius: 8,
                          overflow: 'hidden',
                          boxShadow: isSelected ? `0 0 12px ${theme.accentGlow}` : 'none',
                        }}
                        className="group flex flex-col cursor-pointer"
                      >
                        <div className="p-3 flex-1 flex flex-col">
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              style={{
                                fontFamily: theme.fontMono,
                                fontSize: 10,
                                letterSpacing: '0.08em',
                                color: theme.textLabel,
                              }}
                              className="inline-flex items-center gap-1 uppercase truncate"
                            >
                              <FileCode2 size={11} />
                              {disciplineLabel(res.discipline)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleToggleSave(res.id, e)}
                              aria-label={isSaved ? 'Remove from saved' : 'Save resource'}
                              style={{ color: isSaved ? theme.accentBlue : theme.textMuted }}
                              className="p-1 shrink-0"
                            >
                              <Bookmark
                                size={13}
                                stroke={isSaved ? theme.accentBlue : theme.textMuted}
                                fill={isSaved ? theme.accentBlue : 'none'}
                              />
                            </button>
                          </div>

                          <h3
                            style={{
                              fontSize: 13,
                              fontWeight: 600,
                              color: theme.textPrimary,
                              marginTop: 4,
                            }}
                            className="line-clamp-1"
                          >
                            {res.name}
                          </h3>

                          <p
                            style={{
                              fontSize: 11,
                              color: theme.textMuted,
                              lineHeight: 1.45,
                              marginTop: 4,
                            }}
                            className="line-clamp-2 flex-1"
                          >
                            {res.description}
                          </p>

                          <div
                            style={{
                              borderTop: `1px solid ${theme.borderSubtle}`,
                              marginTop: 8,
                              paddingTop: 6,
                            }}
                            className="flex items-center justify-between gap-1"
                          >
                            <span className="text-[10px] uppercase" style={{ color: theme.textMuted }}>
                              {typeLabel(res.resourceType)}
                            </span>
                            <span
                              style={{
                                fontSize: 11,
                                color: theme.accentBlue,
                                fontWeight: 500,
                              }}
                              className="group-hover:underline truncate"
                            >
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

            {/* Resource Detail & Configuration Drawer */}
            {selectedResource && (
              <aside
                style={{
                  background: theme.bgSurface,
                  borderLeft: `1px solid ${theme.borderSubtle}`,
                }}
                className="fixed inset-0 z-50 lg:static lg:z-auto lg:w-96 shrink-0 flex flex-col overflow-y-auto"
              >
                <div
                  style={{
                    background: theme.bgBase,
                    borderBottom: `1px solid ${theme.borderSubtle}`,
                  }}
                  className="flex items-center justify-between px-4 py-3"
                >
                  <div className="min-w-0">
                    <div
                      style={{
                        fontFamily: theme.fontMono,
                        fontSize: 10,
                        letterSpacing: '0.12em',
                        color: theme.textLabel,
                      }}
                      className="uppercase"
                    >
                      {disciplineLabel(selectedResource.discipline)} · {typeLabel(selectedResource.resourceType)}
                    </div>
                    <h2 style={{ color: theme.textPrimary }} className="text-sm font-semibold truncate">
                      {selectedResource.name}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedResourceId(null)}
                    style={{ color: theme.textMuted }}
                    className="p-1.5 rounded-md"
                    aria-label="Close detail view"
                  >
                    <X size={16} />
                  </button>
                </div>

                <div className="p-4 space-y-4 flex-1 pb-24 lg:pb-4">
                  <div
                    style={{
                      backgroundColor: theme.bgCanvas,
                      border: `1px solid ${theme.borderSubtle}`,
                      borderRadius: 8,
                      padding: 12,
                    }}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="font-mono uppercase" style={{ color: theme.accentBlue }}>
                      {disciplineLabel(selectedResource.discipline)}
                    </span>
                    <span style={{ color: theme.textMuted }}>
                      {typeLabel(selectedResource.resourceType)} · {selectedResource.offlineCapable ? 'Offline Ready' : 'Backend'}
                    </span>
                  </div>

                  <p style={{ color: theme.textMuted, fontSize: 12, lineHeight: 1.6 }}>
                    {selectedResource.description}
                  </p>

                  {selectedResource.included?.length > 0 && (
                    <div>
                      <h4
                        style={{ color: theme.textMuted, fontFamily: theme.fontMono, fontSize: 10, letterSpacing: '0.12em' }}
                        className="uppercase mb-1.5"
                      >
                        Included Capabilities
                      </h4>
                      <ul style={{ color: theme.textPrimary }} className="space-y-1 text-xs">
                        {selectedResource.included.map((item) => (
                          <li key={item} className="flex items-center gap-1.5">
                            <span style={{ backgroundColor: theme.accentBlue }} className="h-1.5 w-1.5 rounded-full shrink-0" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {selectedResource.parameters?.length > 0 && (
                    <div style={{ borderTop: `1px solid ${theme.borderSubtle}` }} className="space-y-2.5 pt-3">
                      <h4
                        style={{ color: theme.textMuted, fontFamily: theme.fontMono, fontSize: 10, letterSpacing: '0.12em' }}
                        className="uppercase"
                      >
                        Parameters
                      </h4>
                      {selectedResource.parameters.map((p) => (
                        <div key={p.name}>
                          <label style={{ color: theme.textPrimary }} className="block text-[11px] font-medium mb-1">
                            {p.label} {p.unit ? <span style={{ color: theme.textMuted }}>({p.unit})</span> : null}
                          </label>
                          {p.type === 'select' ? (
                            <select
                              value={config[p.name] ?? p.default ?? ''}
                              onChange={(e) => setConfig((prev) => ({ ...prev, [p.name]: e.target.value }))}
                              style={{
                                background: theme.bgElevated,
                                border: `1px solid ${theme.borderSubtle}`,
                                color: theme.textPrimary,
                                borderRadius: 6,
                              }}
                              className="w-full h-8 px-2 text-xs"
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
                              style={{
                                background: theme.bgElevated,
                                border: `1px solid ${theme.borderSubtle}`,
                                color: theme.textPrimary,
                                fontFamily: theme.fontMono,
                                borderRadius: 6,
                              }}
                              className="w-full h-8 px-2 text-xs"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {!selectedResource.offlineCapable && !isOnline && (
                    <div
                      style={{
                        border: '1px solid rgba(245,158,11,0.3)',
                        background: 'rgba(245,158,11,0.1)',
                        color: theme.statusAmber,
                      }}
                      className="rounded p-2.5 text-[11px]"
                    >
                      This resource requires an active backend connection to generate its model.
                    </div>
                  )}

                  <div className="space-y-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleOpenWorkspace(selectedResource)}
                      style={{
                        background: theme.accentBlue,
                        color: '#FFFFFF',
                        borderRadius: 8,
                      }}
                      className="w-full flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold"
                    >
                      <ExternalLink size={14} />
                      <span>Configure & Open in {selectedResource.destinationLabel}</span>
                    </button>

                    {selectedResource.supportsInlineGenerate && selectedResource.generatorKey && isOnline && (
                      <button
                        type="button"
                        onClick={() => setInlineGenCount((c) => c + 1)}
                        style={{
                          background: theme.bgElevated,
                          border: `1px solid ${theme.borderSubtle}`,
                          color: theme.textPrimary,
                          borderRadius: 8,
                        }}
                        className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold"
                      >
                        <Play size={13} />
                        <span>Quick 3D/DXF Preview</span>
                      </button>
                    )}
                  </div>

                  {inlineGenCount > 0 && selectedResource.generatorKey && (
                    <div style={{ border: `1px solid ${theme.borderSubtle}`, borderRadius: 8 }} className="h-64 overflow-hidden">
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
