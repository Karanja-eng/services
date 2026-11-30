/**
 * Reconciles the canonical model shape produced by `DrawingIntelligenceBridge.js`
 * and `BIMWorkspaceSync.js` (`{ elements: [{ id, type, x, y, width, height, storyId, properties }], stories, grid }`)
 * into the Z-up Structure Builder `elements[]` and `stories[]` expected by `useWorkspaceState`
 * and `builderModelAdapter.js`.
 */
export function adaptCanonicalToWorkspace(canonical) {
  const rawStories = Array.isArray(canonical?.stories) && canonical.stories.length > 0
    ? canonical.stories
    : [{ id: 'story-1', name: 'Floor 1', elevation: 0, height: 3.5 }];

  const stories = rawStories.map((s, idx) => ({
    name: s.name || `Floor ${idx + 1}`,
    elevation: Number(s.elevation) || 0,
    height: Math.max(2.0, Number(s.height) || 3.5),
  }));

  const storyById = new Map(
    rawStories.map((s, idx) => [s.id || `story-${idx + 1}`, stories[idx]])
  );

  const elements = (canonical?.elements || []).map((el) => {
    const story = storyById.get(el.storyId) || stories[0];
    const baseZ = story.elevation;
    const topZ = story.elevation + story.height;
    const x = Number(el.x) || 0;
    const y = Number(el.y) || 0;
    const w = Math.max(0.1, Number(el.width) || 0.3);
    const h = Math.max(0.1, Number(el.height) || 0.3);
    const baseProps = { material: 'concrete', ...(el.properties || {}) };

    if (el.type === 'column') {
      return {
        id: el.id,
        type: 'column',
        layer: story.name,
        position: { x, y, z: baseZ },
        properties: { ...baseProps, width: w, depth: h, height: story.height },
      };
    }

    if (el.type === 'wall') {
      return {
        id: el.id,
        type: 'wall',
        layer: story.name,
        position: { start: { x, y, z: baseZ }, end: { x: x + w, y, z: baseZ } },
        properties: { ...baseProps, thickness: 0.2, height: story.height },
      };
    }

    if (el.type === 'slab') {
      return {
        id: el.id,
        type: 'slab',
        layer: story.name,
        position: { x: x + w / 2, y: y + h / 2, z: topZ },
        properties: { ...baseProps, width: w, depth: h, thickness: 0.18 },
      };
    }

    // Default: beam spanning along X at topZ
    return {
      id: el.id,
      type: 'beam',
      layer: story.name,
      position: { start: { x, y, z: topZ }, end: { x: x + w, y, z: topZ } },
      properties: { ...baseProps, width: 0.3, depth: Math.max(0.3, Math.min(1.0, h)) },
    };
  });

  return { stories, elements };
}

/**
 * Convert a Structure Builder element (`useWorkspaceState`) into the 2D plan
 * shape expected by `pallete/WorkspaceCanvas.jsx` (`x, y, width, height, storyId, label`).
 */
export function toPaletteElement(el) {
  const props = el.properties || {};
  const pos = el.position || {};
  if (pos.start && pos.end) {
    const dx = Number(pos.end.x) - Number(pos.start.x);
    const dy = Number(pos.end.y) - Number(pos.start.y);
    const len = Math.max(0.1, Math.hypot(dx, dy));
    const cx = (Number(pos.start.x) + Number(pos.end.x)) / 2;
    const cy = (Number(pos.start.y) + Number(pos.end.y)) / 2;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    return {
      id: el.id,
      label: el.id,
      type: el.type,
      storyId: el.layer || 'Floor 1',
      x: cx,
      y: cy,
      width: len,
      height: Number(props.width || props.thickness || 0.3),
      rotation: angle,
      properties: props,
    };
  }
  return {
    id: el.id,
    label: el.id,
    type: el.type,
    storyId: el.layer || 'Floor 1',
    x: Number(pos.x) || 0,
    y: Number(pos.y) || 0,
    width: Number(props.width || 0.3),
    height: Number(props.depth || props.width || 0.3),
    rotation: 0,
    properties: props,
  };
}

/**
 * Convert a `pallete/WorkspaceCanvas.jsx` element back into a Z-up
 * Structure Builder element for `useWorkspaceState` / `builderModelAdapter`.
 */
export function fromPaletteElement(el, stories = []) {
  const story = stories.find((s) => s.name === el.storyId) || stories[0] || { name: 'Floor 1', elevation: 0, height: 3.5 };
  const baseZ = Number(story.elevation) || 0;
  const topZ = baseZ + (Number(story.height) || 3.5);
  const w = Math.max(0.1, Number(el.width) || 0.3);
  const h = Math.max(0.1, Number(el.height) || 0.3);
  const x = Number(el.x) || 0;
  const y = Number(el.y) || 0;
  const id = el.label || el.id;
  const props = { material: 'concrete', ...(el.properties || {}) };

  if (el.type === 'column' || el.type === 'footing') {
    return {
      id,
      type: el.type === 'footing' ? 'column' : 'column',
      layer: story.name,
      position: { x, y, z: el.type === 'footing' ? baseZ - 0.6 : baseZ },
      properties: { ...props, width: w, depth: h, height: el.type === 'footing' ? 0.6 : story.height },
    };
  }

  if (el.type === 'slab') {
    return {
      id,
      type: 'slab',
      layer: story.name,
      position: { x, y, z: topZ },
      properties: { ...props, width: w, depth: h, thickness: Number(props.thickness) > 5 ? Number(props.thickness) / 1000 : (Number(props.thickness) || 0.18) },
    };
  }

  const rad = ((Number(el.rotation) || 0) * Math.PI) / 180;
  const hx = (w / 2) * Math.cos(rad);
  const hy = (w / 2) * Math.sin(rad);
  const z = el.type === 'wall' ? baseZ : topZ;
  return {
    id,
    type: el.type === 'wall' ? 'wall' : 'beam',
    layer: story.name,
    position: {
      start: { x: x - hx, y: y - hy, z },
      end: { x: x + hx, y: y + hy, z },
    },
    properties: {
      ...props,
      width: h,
      depth: el.type === 'wall' ? story.height : Math.max(0.3, h),
      thickness: el.type === 'wall' ? h : undefined,
      height: el.type === 'wall' ? story.height : undefined,
    },
  };
}
