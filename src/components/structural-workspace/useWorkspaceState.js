/**
 * Fundi Studio — Workspace Core State Hook
 * Canonical state for StructuralWorkspace: elements, stories, grid, units, undo/redo.
 */
import { useState, useCallback } from 'react';
import { VIEW_MODES, SAVE_STATUSES } from './types';
import { StructuralGrid } from '../ReinforcedConcrete/FramedandTall/StructuralClasses';

export function buildDefaultStories(count = 3, defaultHeight = 3.5) {
  const n = Math.max(1, Math.min(20, Number(count) || 3));
  return Array.from({ length: n }, (_, i) => ({
    name: `Floor ${i + 1}`,
    elevation: +(i * defaultHeight).toFixed(3),
    height: defaultHeight,
  }));
}

export function useWorkspaceState(initialElements = []) {
  const [stage, setStage] = useState('model');
  const [viewMode, setViewMode] = useState(VIEW_MODES.VIEW_3D);
  const [elements, setElements] = useState(initialElements);
  const [selectedId, setSelectedId] = useState(null);
  const [stories, setStories] = useState(() => buildDefaultStories(3, 3.5));
  const [activeStory, setActiveStory] = useState('Floor 1');
  const [units, setUnits] = useState('m');
  const [grid, setGrid] = useState(() => new StructuralGrid(5));
  const [gridVersion, setGridVersion] = useState(0);
  const [saveStatus, setSaveStatus] = useState(SAVE_STATUSES.SAVED);
  const [history, setHistory] = useState({ past: [], future: [] });
  const [activeDesignerMember, setActiveDesignerMember] = useState(null);
  const [selfWeight, setSelfWeight] = useState(true);
  const [slabLoad, setSlabLoad] = useState({ dead: 5.0, live: 2.5 });
  const [gridSnap, setGridSnap] = useState(true);

  const selectedElement = elements.find((el) => el.id === selectedId) || null;

  const commitElements = useCallback((updater) => {
    setElements((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      setHistory((h) => ({ past: [...h.past.slice(-39), prev], future: [] }));
      return next;
    });
    setSaveStatus(SAVE_STATUSES.UNSAVED);
  }, []);

  const selectElement = useCallback((id) => {
    setSelectedId(id);
    setElements((prev) => prev.map((el) => ({ ...el, selected: el.id === id })));
  }, []);

  const addElements = useCallback((newEls) => {
    if (!newEls || newEls.length === 0) return;
    commitElements((prev) => [...prev, ...newEls]);
    setSelectedId(newEls[newEls.length - 1].id);
  }, [commitElements]);

  const updateElementProperty = useCallback((id, prop, value) => {
    commitElements((prev) =>
      prev.map((el) => {
        if (el.id !== id) return el;
        if (prop === 'layer') return { ...el, layer: value };
        return { ...el, properties: { ...(el.properties || {}), [prop]: value } };
      })
    );
  }, [commitElements]);

  const updateElementPosition = useCallback((id, position) => {
    commitElements((prev) =>
      prev.map((el) => (el.id === id ? { ...el, position } : el))
    );
  }, [commitElements]);

  const deleteElement = useCallback((id) => {
    commitElements((prev) => prev.filter((el) => el.id !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
  }, [commitElements]);

  const copyElement = useCallback((id, offset = { x: 1.5, y: 1.5, z: 0 }) => {
    const src = elements.find((el) => el.id === id);
    if (!src) return;
    const newId = `${src.type.charAt(0).toUpperCase()}${Date.now().toString().slice(-4)}`;
    let newPos = src.position;
    if (src.position?.start && src.position?.end) {
      newPos = {
        start: { x: src.position.start.x + offset.x, y: src.position.start.y + offset.y, z: src.position.start.z + offset.z },
        end: { x: src.position.end.x + offset.x, y: src.position.end.y + offset.y, z: src.position.end.z + offset.z },
      };
    } else if (src.position) {
      newPos = { ...src.position, x: (src.position.x || 0) + offset.x, y: (src.position.y || 0) + offset.y };
    }
    const clone = { ...src, id: newId, position: newPos, selected: true, properties: { ...(src.properties || {}) } };
    commitElements((prev) => [...prev.map((e) => ({ ...e, selected: false })), clone]);
    setSelectedId(newId);
  }, [elements, commitElements]);

  const refreshGrid = useCallback((nextGrid) => {
    if (nextGrid) setGrid(nextGrid);
    setGridVersion((v) => v + 1);
    setSaveStatus(SAVE_STATUSES.UNSAVED);
  }, []);

  const toggleSelfWeight = useCallback((nextVal) => {
    setSelfWeight((prev) => (typeof nextVal === 'boolean' ? nextVal : !prev));
  }, []);

  const toggleGridSnap = useCallback((nextVal) => {
    setGridSnap((prev) => (typeof nextVal === 'boolean' ? nextVal : !prev));
  }, []);

  const updateElementsAnalysisResults = useCallback((forces, stamp) => {
    setElements((prev) =>
      prev.map((el) => ({
        ...el,
        analysisResults: forces?.[el.id] ?? el.analysisResults,
        analysisStamp: stamp,
      }))
    );
  }, []);

  const undo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const prev = h.past[h.past.length - 1];
      setElements(prev);
      return { past: h.past.slice(0, -1), future: [elements, ...h.future] };
    });
  }, [elements]);

  const redo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      setElements(next);
      return { past: [...h.past, elements], future: h.future.slice(1) };
    });
  }, [elements]);

  return {
    stage, setStage, viewMode, setViewMode,
    elements, setElements, addElements, updateElementProperty, updateElementPosition, deleteElement, copyElement,
    selectedId, selectedElement, selectElement,
    stories, setStories, activeStory, setActiveStory,
    units, setUnits, grid, gridVersion, refreshGrid,
    saveStatus, setSaveStatus,
    selfWeight, setSelfWeight, toggleSelfWeight,
    slabLoad, setSlabLoad,
    gridSnap, setGridSnap, toggleGridSnap,
    updateElementsAnalysisResults,
    undo, redo, canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    activeDesignerMember, setActiveDesignerMember,
  };
}
