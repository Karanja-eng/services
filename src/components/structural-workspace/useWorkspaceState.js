/**
 * Fundi Studio — Workspace Core State Hook
 * Strictly <= 100 lines per code modularity rule.
 */
import { useState, useCallback } from 'react';
import { VIEW_MODES, SAVE_STATUSES } from './types';

export function useWorkspaceState(initialElements = []) {
  const [stage, setStage] = useState('model'); // 'model' | 'loads' | 'analysis' | 'design' | 'members' | 'reports'
  const [viewMode, setViewMode] = useState(VIEW_MODES.VIEW_3D);
  const [elements, setElements] = useState(initialElements);
  const [selectedId, setSelectedId] = useState(null);
  const [activeStory, setActiveStory] = useState('Floor 1');
  const [saveStatus, setSaveStatus] = useState(SAVE_STATUSES.SAVED);
  const [history, setHistory] = useState({ past: [], future: [] });
  const [activeDesignerMember, setActiveDesignerMember] = useState(null);

  const selectedElement = elements.find((el) => el.id === selectedId) || null;

  const selectElement = useCallback((id) => {
    setSelectedId(id);
    setElements((prev) =>
      prev.map((el) => ({ ...el, selected: el.id === id }))
    );
  }, []);

  const updateElementProperty = useCallback((id, prop, value) => {
    setElements((prev) => {
      setHistory((h) => ({ past: [...h.past, prev], future: [] }));
      return prev.map((el) => {
        if (el.id !== id) return el;
        const updatedProps = { ...(el.properties || {}), [prop]: value };
        return { ...el, properties: updatedProps };
      });
    });
    setSaveStatus(SAVE_STATUSES.UNSAVED);
  }, []);

  const undo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const prev = h.past[h.past.length - 1];
      const newPast = h.past.slice(0, -1);
      setElements(prev);
      return { past: newPast, future: [elements, ...h.future] };
    });
  }, [elements]);

  const redo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      const newFuture = h.future.slice(1);
      setElements(next);
      return { past: [...h.past, elements], future: newFuture };
    });
  }, [elements]);

  return {
    stage,
    setStage,
    viewMode,
    setViewMode,
    elements,
    setElements,
    selectedId,
    selectedElement,
    selectElement,
    activeStory,
    setActiveStory,
    saveStatus,
    setSaveStatus,
    updateElementProperty,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    activeDesignerMember,
    setActiveDesignerMember,
  };
}
