/**
 * Fundi Studio — Structural Model -> DXF Generator
 *
 * Generates a real DXF drawing from the canonical Structure Builder model via
 * the backend ezdxf endpoint (`/api/cad-ifc/export-structural-dxf`), with an
 * offline-first minimal R12 ASCII DXF fallback so MLightCAD always receives
 * valid structural geometry even without backend connectivity.
 */
import axios from 'axios';
import { API_BASE } from '../../config/runtime';

function buildLocalDxfAscii({ elements = [], activeStory = 'Floor 1', projectName = 'Fundi Studio' }) {
  const scale = 1000; // metres -> millimetres
  const storyEls = elements.filter((el) => !el.layer || el.layer === activeStory);
  const active = storyEls.length > 0 ? storyEls : elements;

  const lines = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$INSUNITS', '70', '4',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  const pushLine = (x1, y1, x2, y2, layer) => {
    lines.push(
      '0', 'LINE',
      '8', layer,
      '10', String(x1.toFixed(1)), '20', String(y1.toFixed(1)), '30', '0',
      '11', String(x2.toFixed(1)), '21', String(y2.toFixed(1)), '31', '0'
    );
  };

  for (const el of active) {
    const pos = el.position || {};
    const props = el.properties || {};
    if (el.type === 'column') {
      const cx = (Number(pos.x) || 0) * scale;
      const cy = (Number(pos.y) || 0) * scale;
      const hw = ((Number(props.width) || 0.3) * scale) / 2;
      const hd = ((Number(props.depth) || 0.3) * scale) / 2;
      pushLine(cx - hw, cy - hd, cx + hw, cy - hd, 'FUNDI_COLUMNS');
      pushLine(cx + hw, cy - hd, cx + hw, cy + hd, 'FUNDI_COLUMNS');
      pushLine(cx + hw, cy + hd, cx - hw, cy + hd, 'FUNDI_COLUMNS');
      pushLine(cx - hw, cy + hd, cx - hw, cy - hd, 'FUNDI_COLUMNS');
    } else if (el.type === 'beam' || el.type === 'wall') {
      const s = pos.start || pos;
      const e = pos.end || pos;
      pushLine(
        (Number(s.x) || 0) * scale,
        (Number(s.y) || 0) * scale,
        (Number(e.x) || 0) * scale,
        (Number(e.y) || 0) * scale,
        el.type === 'wall' ? 'FUNDI_WALLS' : 'FUNDI_BEAMS'
      );
    } else if (el.type === 'slab') {
      const cx = (Number(pos.x) || 0) * scale;
      const cy = (Number(pos.y) || 0) * scale;
      const hw = ((Number(props.width) || 4) * scale) / 2;
      const hd = ((Number(props.depth) || 4) * scale) / 2;
      pushLine(cx - hw, cy - hd, cx + hw, cy - hd, 'FUNDI_SLABS');
      pushLine(cx + hw, cy - hd, cx + hw, cy + hd, 'FUNDI_SLABS');
      pushLine(cx + hw, cy + hd, cx - hw, cy + hd, 'FUNDI_SLABS');
      pushLine(cx - hw, cy + hd, cx - hw, cy - hd, 'FUNDI_SLABS');
    }
  }

  lines.push(
    '0', 'TEXT', '8', 'FUNDI_TITLE',
    '10', '0', '20', '-1200', '30', '0',
    '40', '200', '1', `FUNDI STUDIO - ${projectName} (${activeStory})`
  );
  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

export async function generateStructuralDxfUrl({
  elements = [],
  activeStory = 'Floor 1',
  projectName = 'Fundi Studio Project',
  buildingName = 'Building A',
  grid = null,
}) {
  try {
    const res = await axios.post(
      `${API_BASE}/api/cad-ifc/export-structural-dxf`,
      {
        model_id: 'structural-plan',
        project_name: projectName,
        building_name: buildingName,
        active_story: activeStory,
        elements,
        grid: grid ? { xLines: grid.xLines || [], yLines: grid.yLines || [] } : {},
      },
      { timeout: 8000 }
    );
    if (res.data?.url) {
      return {
        url: `${API_BASE}${res.data.url}?t=${Date.now()}`,
        source: 'backend',
        isBlob: false,
      };
    }
  } catch {
    // Fall back to offline local DXF generation
  }

  const ascii = buildLocalDxfAscii({ elements, activeStory, projectName });
  const blob = new Blob([ascii], { type: 'application/dxf' });
  return {
    url: URL.createObjectURL(blob),
    source: 'local',
    isBlob: true,
  };
}
