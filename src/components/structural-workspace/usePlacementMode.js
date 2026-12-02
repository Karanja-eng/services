/**
 * Fundi Studio — Grid-Snap Placement Mode Hook
 * State machine: 'idle' | 'placing' | 'awaiting_end'
 */
import { useCallback, useEffect, useState } from 'react';

export function snapToGridPoint(point, grid, toleranceFactor = 0.3) {
  if (!point) return null;
  const spX = Number(grid?.spacingX || grid?.spacing || 5);
  const spY = Number(grid?.spacingY || grid?.spacing || 5);
  const ox = Number(grid?.originX || 0);
  const oy = Number(grid?.originY || 0);

  const gx = ox + Math.round((point.x - ox) / spX) * spX;
  const gy = oy + Math.round((point.y - oy) / spY) * spY;
  const dx = Math.abs(point.x - gx);
  const dy = Math.abs(point.y - gy);

  if (dx <= spX * toleranceFactor && dy <= spY * toleranceFactor) {
    return { x: +gx.toFixed(3), y: +gy.toFixed(3), z: Number(point.z || 0), snapped: true };
  }
  return { x: +Number(point.x).toFixed(3), y: +Number(point.y).toFixed(3), z: Number(point.z || 0), snapped: false };
}

export function usePlacementMode(initialType = null) {
  const [elementType, setElementType] = useState(initialType);
  const [state, setState] = useState(initialType ? 'placing' : 'idle');
  const [startNode, setStartNode] = useState(null);
  const [hoverNode, setHoverNode] = useState(null);

  const cancelPlacement = useCallback(() => {
    setState('idle');
    setElementType(null);
    setStartNode(null);
    setHoverNode(null);
  }, []);

  const beginPlacement = useCallback((type) => {
    if (!type || type === 'select') {
      cancelPlacement();
      return;
    }
    setElementType(type);
    setState('placing');
    setStartNode(null);
  }, [cancelPlacement]);

  useEffect(() => {
    if (state === 'idle') return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') cancelPlacement();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, cancelPlacement]);

  const handleNodeClick = useCallback((node, { activeStory, stories = [], onAddElements }) => {
    if (state === 'idle' || !elementType || !node) return false;
    const storyObj = stories.find((s) => s.name === activeStory) || stories[0] || { name: 'Floor 1', elevation: 0, height: 3.5 };
    const baseZ = Number(storyObj.elevation || 0);
    const height = Number(storyObj.height || 3.5);
    const topZ = baseZ + height;

    if (elementType === 'column') {
      const id = `COL-${Date.now().toString().slice(-4)}`;
      onAddElements?.([{
        id,
        type: 'column',
        layer: storyObj.name,
        position: { x: node.x, y: node.y, z: baseZ },
        properties: { width: 0.3, depth: 0.3, height, material: 'C30' },
      }]);
      return true;
    }

    if (elementType === 'beam' || elementType === 'wall') {
      if (state === 'placing') {
        setStartNode({ x: node.x, y: node.y, z: elementType === 'beam' ? topZ : baseZ });
        setState('awaiting_end');
        return true;
      }
      if (state === 'awaiting_end' && startNode) {
        const len = Math.hypot(node.x - startNode.x, node.y - startNode.y);
        if (len < 0.05) return false;
        const z = elementType === 'beam' ? topZ : baseZ;
        const prefix = elementType === 'beam' ? 'BM' : 'WL';
        const id = `${prefix}-${Date.now().toString().slice(-4)}`;
        onAddElements?.([{
          id,
          type: elementType,
          layer: storyObj.name,
          position: {
            start: { x: startNode.x, y: startNode.y, z },
            end: { x: node.x, y: node.y, z },
          },
          properties: elementType === 'beam'
            ? { width: 0.25, depth: 0.5, material: 'C30' }
            : { thickness: 0.2, height, material: 'C30' },
        }]);
        setStartNode(null);
        setState('placing');
        return true;
      }
    }

    if (elementType === 'slab') {
      const id = `SL-${Date.now().toString().slice(-4)}`;
      onAddElements?.([{
        id,
        type: 'slab',
        layer: storyObj.name,
        position: { x: node.x, y: node.y, z: topZ },
        properties: { width: 5.0, depth: 5.0, thickness: 0.2, material: 'C30' },
      }]);
      return true;
    }

    return false;
  }, [state, elementType, startNode]);

  return {
    state,
    elementType,
    startNode,
    hoverNode,
    setHoverNode,
    beginPlacement,
    cancelPlacement,
    handleNodeClick,
    isPlacing: state !== 'idle',
  };
}
