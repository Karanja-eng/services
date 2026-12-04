import React, { useMemo } from 'react';
import { Line, Text } from '@react-three/drei';

const COLUMN_COLOR = '#4A90D9';
const BEAM_COLOR = '#E67E22';
const DEFAULT_COLOR = '#94A3B8';

function resolveMemberEndpoints(el, defaultHeight = 3.5) {
  if (!el) return null;
  if (el.start && el.end) {
    return {
      start: [Number(el.start.x) || 0, Number(el.start.y) || 0, Number(el.start.z) || 0],
      end: [Number(el.end.x) || 0, Number(el.end.y) || 0, Number(el.end.z) || 0],
    };
  }
  const pos = el.position;
  if (pos?.start && pos?.end) {
    return {
      start: [Number(pos.start.x) || 0, Number(pos.start.y) || 0, Number(pos.start.z) || 0],
      end: [Number(pos.end.x) || 0, Number(pos.end.y) || 0, Number(pos.end.z) || 0],
    };
  }
  if (el.type === 'column' && pos && typeof pos.x === 'number') {
    const x = Number(pos.x) || 0;
    const y = Number(pos.y) || 0;
    const z0 = Number(pos.z) || 0;
    const h = Number(el.properties?.height) || defaultHeight;
    return {
      start: [x, y, z0],
      end: [x, y, z0 + h],
    };
  }
  return null;
}

export function FrameScene({
  elements = [],
  results = {},
  memberForces = {},
  floorHeight = 3.5,
}) {
  const members = useMemo(() => {
    const out = [];
    for (let i = 0; i < (elements || []).length; i += 1) {
      const el = elements[i];
      const pts = resolveMemberEndpoints(el, floorHeight);
      if (!pts) continue;
      const color =
        el.type === 'column'
          ? COLUMN_COLOR
          : el.type === 'beam'
            ? BEAM_COLOR
            : DEFAULT_COLOR;
      const force = memberForces?.[el.id] ?? results?.member_forces?.[el.id] ?? null;
      out.push({
        id: el.id || `member-${i}`,
        type: el.type,
        points: [pts.start, pts.end],
        color,
        force,
      });
    }
    return out;
  }, [elements, results, memberForces, floorHeight]);

  if (members.length === 0) {
    return (
      <Text position={[0, 0, 0]} fontSize={0.4} color="#888888" anchorX="center" anchorY="middle">
        No structural elements defined
      </Text>
    );
  }

  return (
    <group>
      {members.map((m) => (
        <Line
          key={m.id}
          points={m.points}
          color={m.color}
          lineWidth={m.type === 'column' ? 3 : 2}
        />
      ))}
    </group>
  );
}

export default FrameScene;
