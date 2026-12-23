import React, { useEffect, useState } from 'react';
import { API_BASE } from '../config/runtime';
import { getContextCount, getViewportHost } from '../bim/ViewportHost';
import { createBIMStore, Commands, emptyModel } from '../bim/engine/bim-store';
import { transform } from '../bim/engine/site-crs';
import { buildTinSurface } from '../bim/engine/site-terrain';

export default function SystemCheckPage({ isDark = false }) {
  const [checks, setChecks] = useState([]);
  const [running, setRunning] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      const out = [];
      // 1. WebGL availability & context count
      try {
        const host = getViewportHost();
        const gl = host.viewer.world.renderer?.three?.getContext();
        const count = getContextCount();
        out.push({
          name: 'WebGL Context',
          ok: Boolean(gl) && count <= 1,
          detail: `available=${Boolean(gl)}, singletonCount=${count}`,
        });
      } catch (e) {
        out.push({ name: 'WebGL Context', ok: false, detail: String(e) });
      }

      // 2. BIMStore create / undo
      try {
        const st = createBIMStore(emptyModel());
        st.execute(
          Commands.addElements([
            {
              id: 'chk_col',
              kind: 'column',
              storeyId: 'storey_0',
              position: { x: 0, y: 0 },
              width: 0.3,
              depth: 0.3,
              height: 3.0,
              baseOffset: 0,
              material: 'concrete',
            },
          ]),
        );
        const afterAdd = st.getModel().elements.length;
        st.undo();
        const afterUndo = st.getModel().elements.length;
        out.push({
          name: 'BIMStore Create/Undo',
          ok: afterAdd === 1 && afterUndo === 0,
          detail: `afterAdd=${afterAdd}, afterUndo=${afterUndo}`,
        });
      } catch (e) {
        out.push({ name: 'BIMStore Create/Undo', ok: false, detail: String(e) });
      }

      // 3. CRS transform sample
      try {
        const wgs = transform({ e: 257500, n: 9857350 }, 32737, 4326);
        const ok = Number.isFinite(wgs.e) && Number.isFinite(wgs.n);
        out.push({
          name: 'CRS Transform (32737 -> 4326)',
          ok,
          detail: `lon=${wgs.e.toFixed(5)}, lat=${wgs.n.toFixed(5)}`,
        });
      } catch (e) {
        out.push({ name: 'CRS Transform (32737 -> 4326)', ok: false, detail: String(e) });
      }

      // 4. TIN sample
      try {
        const tin = buildTinSurface({
          id: 'chk_tin',
          name: 'Check TIN',
          kind: 'EG',
          stations: [
            { id: 's1', name: 's1', e: 0, n: 0, rl: 100, kind: 'spot', provenance: 'imported' },
            { id: 's2', name: 's2', e: 10, n: 0, rl: 101, kind: 'spot', provenance: 'imported' },
            { id: 's3', name: 's3', e: 0, n: 10, rl: 102, kind: 'spot', provenance: 'imported' },
            { id: 's4', name: 's4', e: 10, n: 10, rl: 103, kind: 'spot', provenance: 'imported' },
          ],
          contourIntervalM: 1,
        });
        out.push({
          name: 'TIN Surface Sample',
          ok: tin.triangles.length === 2,
          detail: `triangles=${tin.triangles.length}, contours=${tin.contours.length}`,
        });
      } catch (e) {
        out.push({ name: 'TIN Surface Sample', ok: false, detail: String(e) });
      }

      // 5. Quantity sample
      try {
        const { elementQuantities } = await import('../bim/engine/quantities');
        const m = emptyModel();
        const col = {
          id: 'q1',
          kind: 'column',
          storeyId: 'storey_0',
          position: { x: 0, y: 0 },
          width: 0.4,
          depth: 0.4,
          height: 3.0,
          baseOffset: 0,
          material: 'concrete',
        };
        m.elements.push(col);
        const q = elementQuantities(col, m);
        out.push({
          name: 'QuantityEngine Sample',
          ok: q.length > 0,
          detail: `items=${q.length}`,
        });
      } catch (e) {
        out.push({ name: 'QuantityEngine Sample', ok: false, detail: String(e) });
      }

      // 6. ViewportHost mount/layers check
      try {
        const host = getViewportHost();
        const mount = document.createElement('div');
        mount.style.cssText = 'position:fixed;left:-200px;top:0;width:128px;height:128px;pointer-events:none;';
        let rendered = false;
        let unmount = () => {};
        try {
          document.body.appendChild(mount);
          const renderer = host.viewer.world.renderer?.three;
          const beforeFrame = renderer?.info.render.frame ?? 0;
          unmount = host.mount(mount);
          host.invalidate();
          const canvas = renderer?.domElement;
          rendered =
            Boolean(canvas?.isConnected) &&
            Boolean(canvas?.width) &&
            Boolean(canvas?.height) &&
            (renderer?.info.render.frame ?? 0) > beforeFrame;
        } finally {
          unmount();
          mount.remove();
        }
        out.push({
          name: 'ViewportHost Mount/Render',
          ok: rendered && !host.isSuspended(),
          detail: `rendered=${rendered}, mode=${host.mode}, layers=${host.getLayers().length}, suspended=${host.isSuspended()}`,
        });
      } catch (e) {
        out.push({ name: 'ViewportHost Mount/Render', ok: false, detail: String(e) });
      }

      // 7. Backend router pings
      const endpoints = ['/health', '/surveying_terrain/health', '/surveying_alignment/health', '/soil/index/plasticity-chart'];
      for (const ep of endpoints) {
        try {
          const r = await fetch(`${API_BASE}${ep}`);
          out.push({
            name: `Backend ${ep}`,
            ok: r.ok,
            detail: `HTTP ${r.status}`,
          });
        } catch (e) {
          out.push({
            name: `Backend ${ep}`,
            ok: false,
            detail: 'unreachable (backend offline)',
          });
        }
      }

      if (!cancelled) {
        setChecks(out);
        setRunning(false);
      }
    }
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={`min-h-screen p-6 ${isDark ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-900'}`}>
      <div className="max-w-4xl mx-auto space-y-4">
        <h1 className="text-xl font-bold">Fundi Studio — System Diagnostics</h1>
        <p className="text-xs opacity-75">
          {running ? 'Running diagnostics…' : `Completed ${checks.length} checks (${checks.filter((c) => c.ok).length} passed).`}
        </p>
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-800">
          <table className="w-full text-xs text-left">
            <thead className="bg-gray-100 dark:bg-gray-700">
              <tr>
                <th className="p-2.5">Check</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Detail</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.name} className="border-t border-gray-200 dark:border-gray-700">
                  <td className="p-2.5 font-medium">{c.name}</td>
                  <td className={`p-2.5 font-bold ${c.ok ? 'text-green-600' : 'text-red-500'}`}>
                    {c.ok ? 'PASS' : 'FAIL'}
                  </td>
                  <td className="p-2.5 font-mono">{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
