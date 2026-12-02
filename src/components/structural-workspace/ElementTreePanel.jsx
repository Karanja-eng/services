/**
 * Fundi Studio — Element Tree Panel (ETABS-style Model Explorer)
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns,
  Box,
  Layers,
  Grid3x3,
  Weight,
  Palette,
  Ruler,
  Search,
  Copy,
  Trash2,
  Edit3,
  Crosshair,
  Building2,
  Square,
  PanelLeftClose,
} from 'lucide-react';
import styles from './StructuralWorkspace.module.css';

const TREE_STORAGE_KEY = 'fundi_ws_tree_state';

function loadTreeState() {
  try {
    const raw = localStorage.getItem(TREE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getStatusColor(el, isStale) {
  if (!el) return 'var(--ws-text-dim)';
  const util = el.analysisResults?.utilization;
  if (typeof util === 'number' && util > 1.0) return 'var(--ws-danger)';
  if (el.analysisResults && isStale) return 'var(--ws-warn)';
  if (el.analysisResults) return 'var(--ws-ok)';
  return 'var(--ws-accent)';
}

function TreeRow({
  depth = 0,
  expanded,
  hasChildren,
  onToggle,
  icon: Icon,
  iconColor,
  label,
  count,
  statusColor,
  selected,
  onClick,
  onContextMenu,
  highlightQuery,
}) {
  const renderLabel = () => {
    if (!highlightQuery) return label;
    const idx = label.toLowerCase().indexOf(highlightQuery.toLowerCase());
    if (idx === -1) return label;
    const before = label.slice(0, idx);
    const match = label.slice(idx, idx + highlightQuery.length);
    const after = label.slice(idx + highlightQuery.length);
    return (
      <>
        {before}
        <mark style={{ background: 'var(--ws-accent-dim)', color: '#fff', padding: '0 1px', borderRadius: 2 }}>
          {match}
        </mark>
        {after}
      </>
    );
  };

  return (
    <div
      className={`${styles.wsTreeRow} ${selected ? styles.selected : ''}`}
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <span
        style={{ width: 14, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
        onClick={(e) => {
          if (hasChildren && onToggle) {
            e.stopPropagation();
            onToggle();
          }
        }}
      >
        {hasChildren ? (
          expanded ? <ChevronDown size={12} color="var(--ws-text-muted)" /> : <ChevronRight size={12} color="var(--ws-text-muted)" />
        ) : null}
      </span>
      {Icon && <Icon size={13} color={iconColor || 'var(--ws-text-muted)'} style={{ flexShrink: 0 }} />}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
        {renderLabel()}
      </span>
      {count !== undefined && <span className={styles.wsCountBadge}>{count}</span>}
      {statusColor && <span className={styles.wsStatusDot} style={{ background: statusColor }} />}
    </div>
  );
}

export default function ElementTreePanel({
  projectName = 'Fundi Tower',
  stories = [],
  activeStory,
  onSelectStory,
  elements = [],
  grid,
  selectedId,
  onSelectElement,
  onDuplicateElement,
  onDeleteElement,
  onEditElement,
  isStale,
  onCollapse,
}) {
  const [query, setQuery] = useState('');
  const [openMap, setOpenMap] = useState(() => loadTreeState() || {
    project: true,
    stories: true,
    grid: false,
    loads: false,
    materials: false,
    sections: false,
  });
  const [contextMenu, setContextMenu] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(TREE_STORAGE_KEY, JSON.stringify(openMap));
    } catch {
      // ignore storage quota errors
    }
  }, [openMap]);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  const toggleNode = (key) => setOpenMap((prev) => ({ ...prev, [key]: !prev[key] }));

  const q = query.trim().toLowerCase();

  const groupedByStory = useMemo(() => {
    const map = new Map();
    stories.forEach((s) => map.set(s.name, { story: s, columns: [], beams: [], slabs: [], walls: [] }));
    elements.forEach((el) => {
      const storyName = el.layer || el.story || stories[0]?.name || 'Floor 1';
      if (!map.has(storyName)) {
        map.set(storyName, { story: { name: storyName, elevation: 0 }, columns: [], beams: [], slabs: [], walls: [] });
      }
      const bucket = map.get(storyName);
      if (el.type === 'column') bucket.columns.push(el);
      else if (el.type === 'beam') bucket.beams.push(el);
      else if (el.type === 'slab') bucket.slabs.push(el);
      else if (el.type === 'wall') bucket.walls.push(el);
    });
    return Array.from(map.values());
  }, [stories, elements]);

  const materials = useMemo(() => {
    const set = new Set();
    elements.forEach((el) => set.add(el.properties?.material || 'C25/30'));
    return set.size ? Array.from(set) : ['C25/30', 'S355'];
  }, [elements]);

  const sections = useMemo(() => {
    const set = new Set();
    elements.forEach((el) => {
      if (el.properties?.section) set.add(el.properties.section);
      else if (el.properties?.width && el.properties?.depth) {
        set.add(`${Math.round(el.properties.width * 1000)}×${Math.round(el.properties.depth * 1000)}`);
      }
    });
    return set.size ? Array.from(set) : ['300×300', '254UC73'];
  }, [elements]);

  const gridLabelsX = useMemo(() => {
    const count = Math.max(2, (grid?.xLines?.length || 3));
    return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i)).join(' ');
  }, [grid]);

  const gridLabelsY = useMemo(() => {
    const count = Math.max(2, (grid?.yLines?.length || 2));
    return Array.from({ length: count }, (_, i) => `${i + 1}`).join(' ');
  }, [grid]);

  const matchesQuery = (text) => !q || String(text).toLowerCase().includes(q);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div className={styles.wsPanelHeader}>
        <span>Model Explorer</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontFamily: 'var(--ws-mono)', color: 'var(--ws-text-muted)' }}>{elements.length}</span>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse tree"
              style={{ background: 'transparent', border: 'none', color: 'var(--ws-text-muted)', cursor: 'pointer', padding: 2 }}
            >
              <PanelLeftClose size={13} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.wsTreeSearch}>
        <Search size={12} color="var(--ws-text-muted)" style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)' }} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter elements, stories..."
          className={styles.wsTreeSearchInput}
        />
      </div>

      <div className={styles.wsTreeBody}>
        <TreeRow
          depth={0}
          hasChildren
          expanded={openMap.project}
          onToggle={() => toggleNode('project')}
          onClick={() => toggleNode('project')}
          icon={Building2}
          iconColor="var(--ws-accent)"
          label={`PROJECT — ${projectName}`}
        />

        {openMap.project && (
          <>
            <TreeRow
              depth={1}
              hasChildren
              expanded={openMap.stories}
              onToggle={() => toggleNode('stories')}
              onClick={() => toggleNode('stories')}
              icon={Layers}
              iconColor="var(--ws-accent-hi)"
              label="Stories"
              count={groupedByStory.length}
            />

            {openMap.stories && groupedByStory.map(({ story, columns, beams, slabs, walls }) => {
              const sKey = `story:${story.name}`;
              const isOpen = openMap[sKey] ?? (activeStory === story.name);
              const totalInStory = columns.length + beams.length + slabs.length + walls.length;
              const groups = [
                { key: 'cols', label: 'Columns', icon: Columns, color: 'var(--ws-orange)', items: columns },
                { key: 'beams', label: 'Beams', icon: Box, color: 'var(--ws-accent)', items: beams },
                { key: 'slabs', label: 'Slabs', icon: Square, color: 'var(--ws-purple)', items: slabs },
                { key: 'walls', label: 'Walls', icon: Layers, color: 'var(--ws-text-muted)', items: walls },
              ].filter((g) => g.items.length > 0 && (!q || g.items.some((el) => matchesQuery(el.id) || matchesQuery(el.type))));

              if (q && groups.length === 0 && !matchesQuery(story.name)) return null;

              return (
                <React.Fragment key={story.name}>
                  <TreeRow
                    depth={2}
                    hasChildren={totalInStory > 0}
                    expanded={isOpen || Boolean(q)}
                    onToggle={() => toggleNode(sKey)}
                    onClick={() => onSelectStory?.(story.name)}
                    icon={Layers}
                    iconColor={activeStory === story.name ? 'var(--ws-accent-hi)' : 'var(--ws-text-muted)'}
                    label={`${story.name} (z = ${Number(story.elevation || 0).toFixed(2)} m)`}
                    count={totalInStory}
                    selected={activeStory === story.name && !selectedId}
                    highlightQuery={q}
                  />
                  {(isOpen || Boolean(q)) && groups.map((g) => {
                    const gKey = `${sKey}:${g.key}`;
                    const gOpen = openMap[gKey] ?? true;
                    const visibleItems = g.items.filter((el) => matchesQuery(el.id) || matchesQuery(el.type) || matchesQuery(story.name));
                    return (
                      <React.Fragment key={gKey}>
                        <TreeRow
                          depth={3}
                          hasChildren
                          expanded={gOpen || Boolean(q)}
                          onToggle={() => toggleNode(gKey)}
                          onClick={() => toggleNode(gKey)}
                          icon={g.icon}
                          iconColor={g.color}
                          label={g.label}
                          count={visibleItems.length}
                        />
                        {(gOpen || Boolean(q)) && visibleItems.map((el) => (
                          <TreeRow
                            key={el.id}
                            depth={4}
                            icon={g.icon}
                            iconColor={g.color}
                            label={el.id}
                            statusColor={getStatusColor(el, isStale)}
                            selected={selectedId === el.id}
                            onClick={() => onSelectElement?.(el.id)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              onSelectElement?.(el.id);
                              setContextMenu({ x: e.clientX, y: e.clientY, element: el });
                            }}
                            highlightQuery={q}
                          />
                        ))}
                      </React.Fragment>
                    );
                  })}
                </React.Fragment>
              );
            })}

            <TreeRow
              depth={1}
              hasChildren
              expanded={openMap.grid}
              onToggle={() => toggleNode('grid')}
              onClick={() => toggleNode('grid')}
              icon={Grid3x3}
              label={`Grid System  X: ${gridLabelsX}  Y: ${gridLabelsY}`}
            />

            <TreeRow
              depth={1}
              hasChildren
              expanded={openMap.loads}
              onToggle={() => toggleNode('loads')}
              onClick={() => toggleNode('loads')}
              icon={Weight}
              iconColor="var(--ws-purple)"
              label="Load Patterns"
              count={3}
            />
            {openMap.loads && ['Dead (Gk)', 'Live (Qk)', 'Wind (Wk)'].map((lp) => (
              <TreeRow key={lp} depth={2} icon={Weight} iconColor="var(--ws-purple)" label={lp} />
            ))}

            <TreeRow
              depth={1}
              hasChildren
              expanded={openMap.materials}
              onToggle={() => toggleNode('materials')}
              onClick={() => toggleNode('materials')}
              icon={Palette}
              label="Materials"
              count={materials.length}
            />
            {openMap.materials && materials.map((mat) => (
              <TreeRow key={mat} depth={2} icon={Palette} label={mat} />
            ))}

            <TreeRow
              depth={1}
              hasChildren
              expanded={openMap.sections}
              onToggle={() => toggleNode('sections')}
              onClick={() => toggleNode('sections')}
              icon={Ruler}
              iconColor="var(--ws-orange)"
              label="Sections"
              count={sections.length}
            />
            {openMap.sections && sections.map((sec) => (
              <TreeRow key={sec} depth={2} icon={Ruler} iconColor="var(--ws-orange)" label={sec} />
            ))}
          </>
        )}
      </div>

      {contextMenu && (
        <div className={styles.wsContextMenu} style={{ left: contextMenu.x, top: contextMenu.y }}>
          <button
            type="button"
            className={styles.wsContextMenuItem}
            onClick={() => {
              onEditElement?.(contextMenu.element.id);
              setContextMenu(null);
            }}
          >
            <Edit3 size={13} /> Edit Properties
          </button>
          <button
            type="button"
            className={styles.wsContextMenuItem}
            onClick={() => {
              onDuplicateElement?.(contextMenu.element.id);
              setContextMenu(null);
            }}
          >
            <Copy size={13} /> Duplicate
          </button>
          <button
            type="button"
            className={styles.wsContextMenuItem}
            onClick={() => {
              onSelectElement?.(contextMenu.element.id);
              setContextMenu(null);
            }}
          >
            <Crosshair size={13} /> Select in Viewport
          </button>
          <button
            type="button"
            className={`${styles.wsContextMenuItem} ${styles.danger}`}
            onClick={() => {
              onDeleteElement?.(contextMenu.element.id);
              setContextMenu(null);
            }}
          >
            <Trash2 size={13} /> Delete
          </button>
        </div>
      )}
    </div>
  );
}
