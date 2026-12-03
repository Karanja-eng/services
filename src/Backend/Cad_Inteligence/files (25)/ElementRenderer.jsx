import React, { memo } from 'react';

const MAT = {
  concrete: { fill: '#94a3b8', stroke: '#475569' },
  steel: { fill: '#3b82f6', stroke: '#1e40af' },
  timber: { fill: '#d97706', stroke: '#78350f' },
};

const ACCENT = '#22d3ee';
const GHOST = '#10b981';

/**
 * ElementDefs
 *
 * SVG <defs> content (wall hatch pattern). Render once inside the canvas <defs>.
 */
export function ElementDefs({ isDark = false }) {
  return (
    <pattern
      id="fundi-wall-hatch"
      width="0.16"
      height="0.16"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <line x1="0" y1="0" x2="0" y2="0.16" stroke={isDark ? '#94a3b8' : '#475569'} strokeWidth="0.03" />
    </pattern>
  );
}

/**
 * ElementRenderer
 *
 * Renders one element as SVG in world units. Must be placed inside the canvas
 * world <g>. x/y is the element centre, width runs along the element's local X
 * axis, height along local Y, rotation is in degrees about the centre.
 * Strokes use non-scaling-stroke so line weights stay constant while zooming.
 *
 * Props: element, scale (px per world unit), selected, hovered, dragging,
 * ghost (placement preview), interactive (receives pointer events),
 * isDark, showLabel, onHover(id | null).
 */
function ElementRenderer({
  element,
  scale = 1,
  selected = false,
  hovered = false,
  dragging = false,
  ghost = false,
  interactive = true,
  isDark = false,
  showLabel = true,
  onHover,
}) {
  const { id, type, label } = element;
  const x = Number(element.x) || 0;
  const y = Number(element.y) || 0;
  const w = Math.max(Number(element.width) || 0.3, 0.001);
  const h = Math.max(Number(element.height) || 0.3, 0.001);
  const rot = Number(element.rotation) || 0;
  const inv = 1 / (scale || 1);
  const mat = MAT[element.properties?.material] || MAT.concrete;
  const fill = ghost ? GHOST : mat.fill;
  const stroke = ghost ? GHOST : mat.stroke;
  const hw = w / 2;
  const hh = h / 2;
  const hitW = Math.max(w, 18 * inv);
  const hitH = Math.max(h, 18 * inv);
  const pad = 5 * inv;
  const ne = 'non-scaling-stroke';

  let shape;
  if (type === 'column') {
    shape = (
      <>
        <rect x={-hw} y={-hh} width={w} height={h} fill={fill} stroke={stroke} strokeWidth="1.5" vectorEffect={ne} />
        <path d={`M${-hw} ${-hh}L${hw} ${hh}M${hw} ${-hh}L${-hw} ${hh}`} fill="none" stroke={stroke}
          strokeWidth="1" vectorEffect={ne} />
      </>
    );
  } else if (type === 'beam') {
    shape = (
      <>
        <rect x={-hw} y={-hh} width={w} height={h} fill={fill} fillOpacity="0.55" stroke={stroke}
          strokeWidth="1.25" vectorEffect={ne} />
        <line x1={-hw} y1="0" x2={hw} y2="0" stroke={stroke} strokeWidth="1" strokeDasharray="6 4" vectorEffect={ne} />
      </>
    );
  } else if (type === 'slab') {
    shape = (
      <>
        <rect x={-hw} y={-hh} width={w} height={h} fill={fill} fillOpacity="0.2" stroke={stroke}
          strokeWidth="1.25" strokeDasharray="6 4" vectorEffect={ne} />
        <path d={`M${-hw} ${-hh}L${hw} ${hh}`} fill="none" stroke={stroke} strokeOpacity="0.5"
          strokeWidth="1" vectorEffect={ne} />
      </>
    );
  } else if (type === 'wall') {
    shape = (
      <>
        <rect x={-hw} y={-hh} width={w} height={h} fill={isDark ? '#1e293b' : '#f1f5f9'} />
        <rect x={-hw} y={-hh} width={w} height={h} fill="url(#fundi-wall-hatch)" stroke={stroke}
          strokeWidth="1.5" vectorEffect={ne} />
      </>
    );
  } else if (type === 'footing') {
    const ih = Math.min(hw, hh) * 0.35;
    shape = (
      <>
        <rect x={-hw} y={-hh} width={w} height={h} fill={fill} fillOpacity="0.12" stroke={stroke}
          strokeWidth="1.25" strokeDasharray="8 4" vectorEffect={ne} />
        <rect x={-ih} y={-ih} width={ih * 2} height={ih * 2} fill={fill} fillOpacity="0.4" stroke={stroke}
          strokeWidth="1" vectorEffect={ne} />
      </>
    );
  } else {
    shape = <rect x={-hw} y={-hh} width={w} height={h} fill={fill} fillOpacity="0.4" stroke={stroke}
      strokeWidth="1.25" vectorEffect={ne} />;
  }

  // Label placement uses the rotated bounding box so it stays upright and readable.
  const rad = (rot * Math.PI) / 180;
  const ex = (Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))) / 2;
  const ey = (Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad))) / 2;
  const corner = type === 'column' || type === 'footing';
  const lx = corner ? ex + 3 * inv : 0;
  const ly = corner ? -ey - 3 * inv : 0;

  return (
    <g
      data-element-id={ghost ? undefined : id}
      transform={`translate(${x} ${y})`}
      opacity={ghost ? 0.55 : dragging ? 0.8 : 1}
      pointerEvents={interactive && !ghost ? undefined : 'none'}
      style={interactive && !ghost ? { cursor: dragging ? 'grabbing' : 'move' } : undefined}
      onPointerEnter={onHover && interactive && !ghost ? () => onHover(id) : undefined}
      onPointerLeave={onHover && interactive && !ghost ? () => onHover(null) : undefined}
    >
      <g transform={`rotate(${rot})`}>
        <rect x={-hitW / 2} y={-hitH / 2} width={hitW} height={hitH} fill="transparent" />
        {shape}
        {hovered && !selected && (
          <rect x={-hw - pad} y={-hh - pad} width={w + pad * 2} height={h + pad * 2} fill="none"
            stroke={ACCENT} strokeOpacity="0.6" strokeWidth="1.5" vectorEffect={ne} pointerEvents="none" />
        )}
        {selected && (
          <rect x={-hw - pad} y={-hh - pad} width={w + pad * 2} height={h + pad * 2} fill="none"
            stroke={ACCENT} strokeWidth="2" strokeDasharray="5 3" vectorEffect={ne} pointerEvents="none" />
        )}
      </g>
      {showLabel && !ghost && label ? (
        <text
          x={lx}
          y={ly}
          fontSize={11 * inv}
          textAnchor={corner ? 'start' : 'middle'}
          dominantBaseline="central"
          pointerEvents="none"
          style={{
            fill: isDark ? '#e2e8f0' : '#0f172a',
            paintOrder: 'stroke',
            stroke: isDark ? '#020617' : '#ffffff',
            strokeWidth: 3 * inv,
            strokeLinejoin: 'round',
            userSelect: 'none',
          }}
        >
          {label}
        </text>
      ) : null}
    </g>
  );
}

export default memo(ElementRenderer);
