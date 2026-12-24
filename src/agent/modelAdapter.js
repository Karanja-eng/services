/**
 * Phase 13 — Model-Independent Agent Provider Architecture.
 *
 * Separates UI, conversation, intent/workflow routing, tool execution, and
 * artifact management from the underlying LLM so the trained model can be
 * swapped in later via `RealModelProvider` without redesigning the UI.
 */
import axios from 'axios';
import { API_BASE } from '../config/runtime';
import { TOOL_SCHEMAS, executeTool } from './toolRegistry';

export const AGENT_MODES = {
  DEVELOPMENT: 'development',
  REAL_MODEL: 'real_model',
};

function parseBeamDimensions(text) {
  const wMatch = text.match(/(\d+(?:\.\d+)?)\s*mm\s*wide|width\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*mm/i);
  const dMatch = text.match(/(\d+(?:\.\d+)?)\s*mm\s*deep|depth\s*(?:to|of)?\s*(\d+(?:\.\d+)?)\s*mm/i);
  const sMatch = text.match(/(\d+(?:\.\d+)?)\s*m\s*(?:span|long)?|span\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*m/i);
  return {
    width_mm: wMatch ? Number(wMatch[1] || wMatch[2]) : undefined,
    depth_mm: dMatch ? Number(dMatch[1] || dMatch[2]) : undefined,
    span_m: sMatch ? Number(sMatch[1] || sMatch[2]) : undefined,
  };
}

/**
 * Deterministic Development Agent exercising Scenarios 1-6 without a trained LLM.
 */
export const DevelopmentModelProvider = {
  id: 'development_agent',
  label: 'Development Agent (Deterministic)',

  async runTurn({ prompt, artifacts = [], onTimelineStep }) {
    const q = prompt.trim();
    const lower = q.toLowerCase();
    const step = (msg, status = 'done') => onTimelineStep?.({ id: `${Date.now()}-${Math.random()}`, label: msg, status });

    step('Understanding engineering request');

    // Scenario 5: Drawing revision (e.g. "Increase the beam depth to 650mm and update the drawing")
    if ((lower.includes('increase') || lower.includes('revise') || lower.includes('update')) && lower.includes('depth')) {
      const dims = parseBeamDimensions(q);
      const existingBeam = [...artifacts].reverse().find((a) => a.type === 'cad' || a.type === 'form');
      const prevParams = existingBeam?.data?.parameters || { span_m: 6, width_mm: 300, depth_mm: 600, udl_kn_m: 25 };
      const nextParams = { ...prevParams, depth_mm: dims.depth_mm || 650 };

      step('Recalculating RC beam design');
      const design = await executeTool('beam_design', nextParams);
      step('Regenerating DXF via CAD Generator');
      const cad = await executeTool('cad_draw', {
        ...nextParams,
        ...design.data,
        drawing_revision: (existingBeam?.revision || 1) + 1,
      });
      step('Opening updated drawing in MLightCAD');

      return {
        provider: this.id,
        reply: `Updated beam depth to **${nextParams.depth_mm} mm**. Recalculated EC2 reinforcement (**${design.data.bot_bar_count}H${design.data.bot_bar_dia_mm}**, M_Ed = ${design.data.M_Ed_kNm} kNm) and regenerated the DXF (Rev ${(existingBeam?.revision || 1) + 1}) in MLightCAD.`,
        actions: [
          {
            type: 'revise_artifact',
            targetId: existingBeam?.id,
            artifactType: 'cad',
            title: `RC Beam ${nextParams.width_mm}×${nextParams.depth_mm}mm`,
            sourceTool: 'cad_draw',
            data: { ...cad.data, parameters: nextParams, design: design.data },
            fileRef: cad.data?.dxf_api_url,
          },
        ],
      };
    }

    // Scenario 6: Multi-step (beam + drawing + quantity schedule)
    if (lower.includes('beam') && (lower.includes('schedule') || lower.includes('quantity') || lower.includes('takeoff'))) {
      const dims = parseBeamDimensions(q);
      const params = { span_m: dims.span_m || 6, width_mm: dims.width_mm || 300, depth_mm: dims.depth_mm || 600, udl_kn_m: 25, fck_mpa: 30 };

      step('Running deterministic EC2 beam calculations');
      const design = await executeTool('beam_design', params);
      step('Generating reinforcement DXF via CAD Generator');
      const cad = await executeTool('cad_draw', { ...params, ...design.data });
      step('Extracting quantities & schedule');
      const takeoff = await executeTool('takeoff_extract', params);
      step('Opening linked CAD & Takeoff workspaces');

      return {
        provider: this.id,
        reply: `Completed multi-step beam workflow:\n1. **EC2 Design:** ${design.data.bot_bar_count}H${design.data.bot_bar_dia_mm} bottom steel (${design.data.status})\n2. **CAD Drawing:** Generated editable DXF (${cad.data.entity_count} entities, ${cad.data.xdata_count} XDATA)\n3. **Quantity Schedule:** Extracted concrete, formwork, and steel quantities.`,
        actions: [
          {
            type: 'generate_artifact',
            artifactType: 'cad',
            title: `Beam ${params.width_mm}×${params.depth_mm}mm DXF`,
            sourceTool: 'cad_draw',
            data: { ...cad.data, parameters: params, design: design.data },
            fileRef: cad.data?.dxf_api_url,
          },
          {
            type: 'generate_artifact',
            artifactType: 'takeoff',
            title: `Beam Quantity Schedule`,
            sourceTool: 'takeoff_extract',
            data: takeoff.data,
          },
        ],
      };
    }

    // Scenario 1: RC Beam Design
    if (lower.includes('beam')) {
      const dims = parseBeamDimensions(q);
      if (!dims.width_mm || !dims.depth_mm || !dims.span_m) {
        step('Requesting missing beam parameters via structured form');
        return {
          provider: this.id,
          reply: 'Please confirm the remaining RC beam design parameters in the form so I can run EC2 calculations and generate the DXF drawing.',
          actions: [
            {
              type: 'open_form',
              artifactType: 'form',
              title: 'RC Beam Design Parameters',
              sourceTool: 'beam_design',
              data: {
                schema: TOOL_SCHEMAS.beam_design,
                initialValues: {
                  span_m: dims.span_m || 6.0,
                  width_mm: dims.width_mm || 300,
                  depth_mm: dims.depth_mm || 600,
                  udl_kn_m: 25.0,
                  fck_mpa: 30,
                },
              },
            },
          ],
        };
      }

      const params = { ...dims, udl_kn_m: 25.0, fck_mpa: 30 };
      step('Running EC2 beam design calculations');
      const design = await executeTool('beam_design', params);
      step('Invoking CAD Generator for reinforcement DXF');
      const cad = await executeTool('cad_draw', { ...params, ...design.data });
      step('Opening DXF in MLightCAD workspace');

      return {
        provider: this.id,
        reply: `**RC Beam Designed (${params.width_mm}×${params.depth_mm} mm, L = ${params.span_m} m):**\n- Bending: M_Ed = **${design.data.M_Ed_kNm} kNm**, Shear: V_Ed = **${design.data.V_Ed_kN} kN**\n- Reinforcement: **${design.data.bot_bar_count}H${design.data.bot_bar_dia_mm}** (${design.data.As_prov_mm2} mm² provided vs ${design.data.As_req_mm2} mm² required)\n- Status: **${design.data.status}**\n\nGenerated DXF opened in MLightCAD. You can say *"Increase the beam depth to 650mm and update the drawing"* to revise.`,
        actions: [
          {
            type: 'generate_artifact',
            artifactType: 'cad',
            title: `Beam ${params.width_mm}×${params.depth_mm}mm Detail`,
            sourceTool: 'cad_draw',
            data: { ...cad.data, parameters: params, design: design.data },
            fileRef: cad.data?.dxf_api_url,
          },
        ],
      };
    }

    // Scenario 2b: Agent proposes adding a QS dimension line (creates pending proposal)
    if (
      (lower.includes('add') || lower.includes('propose') || lower.includes('measure')) &&
      (lower.includes('dimension') || lower.includes('trench') || lower.includes('excavat') || lower.includes('qs') || lower.includes('line'))
    ) {
      step('Searching QS item library');
      const searchRes = await executeTool('search_items', { query: q.replace(/add|propose|measure|dimension|line|qs/gi, '').trim() || 'excavate trench', limit: 3 });
      const firstHit = searchRes.data?.items?.[0];
      const text = firstHit?.description || 'Excavate foundation trench not exceeding 1.5 m deep';
      const unit = ['nr', 'm', 'm2', 'm3', 'kg', 't'].includes(firstHit?.unit) ? firstHit.unit : 'm3';
      const dims = unit === 'nr' ? [] : unit === 'm' ? [10] : unit === 'm2' ? [10, 0.6] : [10, 0.6, 1.2];
      step('Creating QS proposal for review');
      const propRes = await executeTool('add_dimension', {
        timesing: [1],
        dims,
        descriptions: [{ bill: 'B', section: 'EARTHWORKS (Class E)', text, unit }],
      });
      const p = propRes.proposal;
      return {
        provider: this.id,
        reply: `Proposed QS dimension line **${p?.id}** for **"${text}"** (${dims.join(' × ') || '1'} ${unit}). Review and click **Approve** or **Reject** below.`,
        actions: [],
      };
    }

    // Scenario 2c: Agent proposes QS undo
    if (lower.includes('undo') && (lower.includes('qs') || lower.includes('takeoff') || lower.includes('boq') || lower.includes('last'))) {
      step('Creating QS undo proposal');
      const propRes = await executeTool('undo', {});
      const p = propRes.proposal;
      return {
        provider: this.id,
        reply: `Proposed **Undo** (**${p?.id}**). Review and click **Approve** or **Reject** below.`,
        actions: [],
      };
    }

    // Scenario 2: Quantity Takeoff & BOQ
    if (lower.includes('boq') || lower.includes('takeoff') || lower.includes('quantit')) {
      step('Extracting project takeoff quantities');
      const takeoff = await executeTool('takeoff_extract', {});
      step('Building priced BOQ from takeoff');
      const boq = await executeTool('boq_generate', {});
      step('Opening BOQ & Takeoff workspaces');

      return {
        provider: this.id,
        reply: `Prepared **Quantity Takeoff** (${takeoff.data.items.length} items) and **Bill of Quantities** (Total: **KES ${boq.data.total.toLocaleString()}**). You can edit rates/quantities directly in the BOQ workspace or open the full BOQ editor.`,
        actions: [
          {
            type: 'generate_artifact',
            artifactType: 'takeoff',
            title: 'Project Quantity Takeoff',
            sourceTool: 'takeoff_extract',
            data: takeoff.data,
          },
          {
            type: 'generate_artifact',
            artifactType: 'boq',
            title: 'Project Bill of Quantities',
            sourceTool: 'boq_generate',
            data: boq.data,
          },
        ],
      };
    }

    // Scenario 3: Structural Analysis
    if (lower.includes('analy') || lower.includes('frame') || lower.includes('pynite') || lower.includes('anastruct')) {
      step('Assessing model & routing through Multi-Solver Orchestrator');
      const res = await executeTool('structural_analysis', { span_m: 6.0, udl_kn_m: 10.0, preferred_solver: 'auto' });
      const c0 = res.data?.cases?.[0];
      const maxM = c0?.member_forces?.B1?.max_moment_z ?? 0;
      const r1 = c0?.reactions?.N1?.fy ?? 0;
      step('Opening Structural Analysis workspace');

      return {
        provider: this.id,
        reply: `Analysis converged via **${res.data.solver_name} ${res.data.solver_version}** (${res.data.analysis_method}).\n- Support reaction R1 = **${(r1 / 1000).toFixed(2)} kN**\n- Max bending moment = **${(maxM / 1000).toFixed(2)} kNm**\n\n*${res.data.verification_disclaimer}*`,
        actions: [
          {
            type: 'generate_artifact',
            artifactType: 'analysis',
            title: `Analysis (${res.data.solver_name})`,
            sourceTool: 'structural_analysis',
            data: res.data,
          },
        ],
      };
    }

    // Scenario 4: Document Generation
    if (lower.includes('report') || lower.includes('document') || lower.includes('spec')) {
      step('Compiling verified design & analysis summary');
      const doc = await executeTool('document_report', { title: 'Structural Design & Analysis Report' });
      step('Opening Document workspace');

      return {
        provider: this.id,
        reply: 'Generated the **Structural Design & Analysis Report** in the Document workspace. You can review, edit, or export it.',
        actions: [
          {
            type: 'generate_artifact',
            artifactType: 'document',
            title: doc.data.title,
            sourceTool: 'document_report',
            data: doc.data,
          },
        ],
      };
    }

    step('Ready');
    return {
      provider: this.id,
      reply: 'Development Agent ready. Try one of the engineering workflows:\n- *"Design a reinforced concrete beam 300mm wide, 600mm deep, with a 6m span."*\n- *"Analyze this structural frame."*\n- *"Prepare a quantity takeoff and BOQ for this project."*\n- *"Generate a structural design report."*',
      actions: [],
    };
  },
};

/**
 * Real Model Provider — connects to the backend AI streaming/chat endpoint
 * using the exact same structured response contract.
 */
export const RealModelProvider = {
  id: 'real_model',
  label: 'Fundi AI Model',

  async runTurn({ prompt, history = [], onTimelineStep }) {
    onTimelineStep?.({ id: 'connect', label: 'Querying Fundi AI model endpoint' });
    const res = await axios.post(`${API_BASE}/chat`, { message: prompt, history });
    return {
      provider: this.id,
      reply: res.data?.reply || res.data?.response || JSON.stringify(res.data),
      actions: res.data?.actions || [],
    };
  },
};

export function getModelProvider(mode) {
  return mode === AGENT_MODES.REAL_MODEL ? RealModelProvider : DevelopmentModelProvider;
}
