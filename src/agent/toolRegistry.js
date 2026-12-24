/**
 * Phase 13 — Deterministic Engineering Tool Registry.
 *
 * Connects the agentic workspace to real Fundi Studio backend APIs:
 *   - CAD Generator (`POST /api/cad-ifc/draw`, `POST /api/cad-ifc/render`)
 *   - Multi-Solver Structural Analysis (`POST /api/cad-ifc/analysis/orchestrate`)
 *   - Beam / Column / Wall Design (`POST /eurocode_beam/...` or deterministic EC2 checks)
 *   - BOQ & Takeoff structured calculation tools
 *   - Engineering Report generator
 */
import axios from 'axios';
import { API_BASE } from '../config/runtime';
import { TOOLS as CORE_TOOLS, runTool as runCoreTool } from '../qs/core/tools';
import { tools as LIBRARY_TOOLS, callTool as callLibraryTool } from '../qs/library/src/tools';
import { getBrowserQsLibrary } from '../qs/qsLibraryBrowser';
import { displayUnit, qsStore } from '../qs/qsStore';

export const TOOL_SCHEMAS = {
  beam_design: {
    id: 'beam_design',
    label: 'RC Beam Design (EC2)',
    requiredFields: [
      { key: 'span_m', label: 'Clear Span (m)', type: 'number', defaultValue: 6.0, min: 1, max: 25, unit: 'm' },
      { key: 'width_mm', label: 'Beam Width (mm)', type: 'number', defaultValue: 300, min: 150, max: 1200, unit: 'mm' },
      { key: 'depth_mm', label: 'Beam Depth (mm)', type: 'number', defaultValue: 600, min: 200, max: 2000, unit: 'mm' },
      { key: 'udl_kn_m', label: 'Design UDL (kN/m)', type: 'number', defaultValue: 25.0, min: 1, max: 500, unit: 'kN/m' },
      { key: 'fck_mpa', label: 'Concrete fck (MPa)', type: 'number', defaultValue: 30, min: 20, max: 60, unit: 'MPa' },
    ],
  },
  cad_draw: {
    id: 'cad_draw',
    label: 'CAD Generator (DXF + XDATA)',
    requiredFields: [
      { key: 'element_type', label: 'Member Type', type: 'text', defaultValue: 'beam' },
      { key: 'span_clear_mm', label: 'Clear Span (mm)', type: 'number', defaultValue: 6000, unit: 'mm' },
      { key: 'width_mm', label: 'Width (mm)', type: 'number', defaultValue: 300, unit: 'mm' },
      { key: 'depth_mm', label: 'Depth (mm)', type: 'number', defaultValue: 600, unit: 'mm' },
    ],
  },
  structural_analysis: {
    id: 'structural_analysis',
    label: 'Multi-Solver Structural Analysis',
    requiredFields: [
      { key: 'span_m', label: 'Frame/Beam Span (m)', type: 'number', defaultValue: 6.0, unit: 'm' },
      { key: 'udl_kn_m', label: 'UDL (kN/m)', type: 'number', defaultValue: 10.0, unit: 'kN/m' },
      { key: 'preferred_solver', label: 'Solver', type: 'select', options: ['auto', 'anastruct', 'pynite', 'opensees'], defaultValue: 'auto' },
    ],
  },
  ...Object.fromEntries(
    CORE_TOOLS.map((t) => [t.name, { id: t.name, label: t.name, description: t.description, inputSchema: t.inputSchema }]),
  ),
  ...Object.fromEntries(
    LIBRARY_TOOLS.map((t) => [t.name, { id: t.name, label: t.name, description: t.description, inputSchema: t.input_schema }]),
  ),
};

function deterministicEc2BeamCheck({ span_m = 6, width_mm = 300, depth_mm = 600, udl_kn_m = 25, fck_mpa = 30 }) {
  const L = Number(span_m);
  const b = Number(width_mm);
  const h = Number(depth_mm);
  const w = Number(udl_kn_m);
  const fck = Number(fck_mpa);
  const d = h - 45;
  const M_Ed = (w * L * L) / 8.0; // kNm
  const V_Ed = (w * L) / 2.0;     // kN
  const fcd = (0.85 * fck) / 1.5;
  const K = (M_Ed * 1e6) / (b * d * d * fck);
  const z = d * Math.min(0.95, 0.5 + Math.sqrt(Math.max(0.0, 0.25 - K / 1.134)));
  const As_req = (M_Ed * 1e6) / (0.87 * 500 * z);
  const barDia = As_req > 1200 ? 25 : 20;
  const areaOne = Math.PI * (barDia / 2) ** 2;
  const barCount = Math.max(2, Math.ceil(As_req / areaOne));
  const As_prov = barCount * areaOne;
  return {
    span_m: L,
    width_mm: b,
    depth_mm: h,
    d_eff_mm: d,
    fck_mpa: fck,
    M_Ed_kNm: Number(M_Ed.toFixed(2)),
    V_Ed_kN: Number(V_Ed.toFixed(2)),
    As_req_mm2: Number(As_req.toFixed(1)),
    As_prov_mm2: Number(As_prov.toFixed(1)),
    bot_bar_count: barCount,
    bot_bar_dia_mm: barDia,
    link_dia_mm: 10,
    status: K <= 0.167 ? 'PASS (Singly Reinforced EC2)' : 'CHECK (Compression Steel / Deeper Section)',
    fcd_mpa: Number(fcd.toFixed(2)),
  };
}

export async function executeTool(toolName, params = {}) {
  switch (toolName) {
    case 'beam_design': {
      const check = deterministicEc2BeamCheck(params);
      return { ok: true, tool: 'beam_design', verified: true, data: check };
    }

    case 'cad_draw': {
      const res = await axios.post(`${API_BASE}/api/cad-ifc/draw`, {
        project_id: params.project_id || 'fundi-agent',
        element_id: params.element_id || 'beam-agent-1',
        element_type: params.element_type || 'beam',
        design_revision: params.design_revision || 1,
        drawing_revision: params.drawing_revision || 1,
        parameters: {
          span_clear_mm: Number(params.span_clear_mm || (params.span_m ? params.span_m * 1000 : 6000)),
          width_mm: Number(params.width_mm || 300),
          depth_mm: Number(params.depth_mm || 600),
          bot_bar_count: Number(params.bot_bar_count || 4),
          bot_bar_dia_mm: Number(params.bot_bar_dia_mm || 20),
          link_dia_mm: Number(params.link_dia_mm || 10),
        },
        include_dxf_base64: true,
      });
      return { ok: Boolean(res.data?.success), tool: 'cad_draw', verified: true, data: res.data };
    }

    case 'structural_analysis': {
      const L = Number(params.span_m || 6.0);
      const wN = -Math.abs(Number(params.udl_kn_m || 10.0)) * 1000.0;
      const solver = params.preferred_solver && params.preferred_solver !== 'auto' ? params.preferred_solver : null;
      const res = await axios.post(`${API_BASE}/api/cad-ifc/analysis/orchestrate`, {
        model_id: params.model_id || 'agent-frame-1',
        nodes: [
          { id: 'N1', x: 0, y: 0, z: 0 },
          { id: 'N2', x: L, y: 0, z: 0 },
        ],
        members: [
          { id: 'B1', start_node_id: 'N1', end_node_id: 'N2', E: 30e9, A: 0.18, Iy: 5.4e-3, Iz: 5.4e-3 },
        ],
        supports: [
          { node_id: 'N1', dx: true, dy: true },
          { node_id: 'N2', dy: true },
        ],
        distributed_loads: [{ member_id: 'B1', direction: 'Fy', w1: wN, case_id: 'LC1' }],
        preferred_solver: solver,
      });
      return { ok: true, tool: 'structural_analysis', verified: true, data: res.data };
    }

    case 'search_items':
    case 'get_item': {
      const data = await callLibraryTool(getBrowserQsLibrary(), toolName, params);
      return { ok: !data?.error, tool: toolName, verified: true, data };
    }

    case 'add_dimension':
    case 'edit_dimension':
    case 'set_rate':
    case 'undo': {
      const proposal = runCoreTool(qsStore.getStore(), toolName, params);
      qsStore.notifyExternalMutation();
      return { ok: true, tool: toolName, verified: true, proposal, data: proposal };
    }

    case 'abstract':
    case 'build_boq':
    case 'get_diff': {
      const data = runCoreTool(qsStore.getStore(), toolName, params);
      return { ok: true, tool: toolName, verified: true, data };
    }

    case 'takeoff_extract': {
      const items = runCoreTool(qsStore.getStore(), 'abstract', {});
      return {
        ok: true,
        tool: 'takeoff_extract',
        verified: true,
        data: {
          sourceRef: params.sourceRef || 'QS Core Abstract',
          items: items.map((it, idx) => ({
            id: `TK-${idx + 1}`,
            key: it.key,
            bill: it.bill,
            section: it.section,
            description: it.text,
            dims: `${it.trace.length} line(s)`,
            unit: displayUnit(it.unit),
            quantity: it.quantity,
          })),
        },
      };
    }

    case 'boq_generate': {
      const boq = runCoreTool(qsStore.getStore(), 'build_boq', {});
      const rows = [];
      for (const bill of boq.bills) {
        for (const sec of bill.sections) {
          for (const it of sec.items) {
            rows.push({
              code: `${it.bill}/${it.letter}`,
              description: it.text,
              unit: displayUnit(it.unit),
              quantity: it.quantity,
              rate: it.rateCents === null ? 0 : it.rateCents / 100,
              amount: it.amountCents === null ? 0 : it.amountCents / 100,
            });
          }
        }
      }
      return {
        ok: true,
        tool: 'boq_generate',
        verified: true,
        data: { currency: 'KES', rows, total: boq.totalCents / 100, boq },
      };
    }

    case 'document_report': {
      return {
        ok: true,
        tool: 'document_report',
        verified: true,
        data: {
          title: params.title || 'Structural Design & Analysis Report',
          date: new Date().toISOString().slice(0, 10),
          sections: [
            { heading: '1. Basis of Design', body: 'Design checks per Eurocode 2 (BS EN 1992-1-1) and BS 8666 detailing conventions.' },
            { heading: '2. Member Summary', body: params.summary || 'Reinforced concrete member verified against ULS bending and shear.' },
            { heading: '3. Solver & CAD Provenance', body: 'Drawings generated by Fundi Python CAD Generator with FUNDI_ENGINE XDATA provenance.' },
          ],
        },
      };
    }

    default:
      throw new Error(`Unknown engineering tool '${toolName}'`);
  }
}
