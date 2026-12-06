import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AcApDocManager,
  AcEdOpenMode,
  acuiRegisterSimpleUiPlugin,
  acedApplyUiTheme,
  cadEngineStatus,
  CAD_WORKER_URLS,
} from '../interop/compat/cadSimpleViewer';
import {
  isDwgFile,
  isDwgConverterRegistered,
  LIBREDWG_WORKER_URL,
  registerLibreDwgConverter,
} from '../interop/compat/dwgConverter';
import { createViewerContainer } from '../interop/viewerHost';

/**
 * React hook wrapping MLightCAD 1.7.5 (`@mlightcad/cad-simple-viewer`)
 * with LibreDWG support for `.dwg` and `.dxf` files.
 *
 * @param {React.RefObject<HTMLElement>} containerRef
 * @param {File|ArrayBuffer|null} [initialFile]
 * @returns {{
 *   openFile: (file: File|ArrayBuffer, fileName?: string) => Promise<boolean>,
 *   currentView: object|null,
 *   zoomIn: () => void,
 *   zoomOut: () => void,
 *   fitToView: () => void,
 *   exportSVG: () => string|null,
 *   isReady: boolean,
 *   initError: string|null,
 * }}
 */
export function useMLightCAD(containerRef, initialFile = null) {
  const [currentView, setCurrentView] = useState(null);
  const [isReady, setIsReady] = useState(false);
  const [initError, setInitError] = useState(null);

  const managerRef = useRef(null);
  const hostChildRef = useRef(null);

  const openFile = useCallback(async (fileOrBuffer, explicitName) => {
    const manager = managerRef.current;
    if (!manager) {
      setInitError('MLightCAD engine is not initialised.');
      return false;
    }

    try {
      let buffer;
      let fileName = explicitName || 'drawing.dxf';
      if (fileOrBuffer instanceof ArrayBuffer) {
        buffer = fileOrBuffer;
      } else if (fileOrBuffer && typeof fileOrBuffer.arrayBuffer === 'function') {
        buffer = await fileOrBuffer.arrayBuffer();
        fileName = explicitName || fileOrBuffer.name || fileName;
      } else {
        throw new Error('Unsupported file input; expected File or ArrayBuffer.');
      }

      if (isDwgFile(fileName) && !isDwgConverterRegistered) {
        await registerLibreDwgConverter(LIBREDWG_WORKER_URL);
      }

      const ok = await manager.openDocument(fileName, buffer, {
        mode: AcEdOpenMode.Write,
        progressiveRendering: false,
      });
      if (!ok) {
        throw new Error(`MLightCAD could not parse ${fileName}.`);
      }

      manager.sendStringToExecute('zoom\ne\n');
      setCurrentView(manager.curView ?? manager.activeView ?? manager.view ?? null);
      setInitError(null);
      return true;
    } catch (err) {
      setInitError(err?.message || 'Failed to open CAD file.');
      return false;
    }
  }, []);

  useEffect(() => {
    const host = containerRef?.current;
    if (!host) return undefined;

    const status = cadEngineStatus();
    if (!status.available) {
      setInitError(status.reason || 'MLightCAD is unavailable.');
      return undefined;
    }

    let disposed = false;
    let instance = null;

    async function init() {
      try {
        const existing = AcApDocManager.tryGetInstance();
        if (existing) await existing.destroy();

        try {
          await registerLibreDwgConverter(LIBREDWG_WORKER_URL);
        } catch {
          /* DXF remains functional even if DWG worker cannot register */
        }

        acedApplyUiTheme('dark', host);
        hostChildRef.current = createViewerContainer(host);

        const manager = AcApDocManager.createInstance({
          container: hostChildRef.current,
          autoResize: true,
          useMainThreadDraw: true,
          disableExport: false,
          webworkerFileUrls: CAD_WORKER_URLS,
          checkWorkersOnInit: true,
        });

        if (!manager) {
          throw new Error('AcApDocManager.createInstance returned null.');
        }

        if (acuiRegisterSimpleUiPlugin && !disposed) {
          await acuiRegisterSimpleUiPlugin(manager.pluginManager, {
            host,
            dockPanel: { defaultOpen: false, defaultSide: 'left', defaultWidth: 260 },
            toolbar: { placement: 'right', items: 'default', collapsible: true },
          });
        }

        if (disposed) {
          await manager.destroy?.();
          return;
        }

        managerRef.current = manager;
        instance = manager;
        setCurrentView(manager.curView ?? manager.activeView ?? manager.view ?? null);
        setIsReady(true);
        setInitError(null);

        if (initialFile) {
          await openFile(initialFile);
        }
      } catch (err) {
        if (!disposed) {
          setInitError(err?.message || 'MLightCAD initialization failed.');
        }
      }
    }

    init();

    return () => {
      disposed = true;
      managerRef.current = null;
      setIsReady(false);
      setCurrentView(null);
      if (instance) {
        instance.destroy?.().catch(() => {});
      }
      hostChildRef.current?.remove();
      hostChildRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef]);

  const zoomIn = useCallback(() => {
    const view = managerRef.current?.curView ?? managerRef.current?.activeView;
    if (view && typeof view.zoom === 'function') {
      view.zoom(1.25);
    } else {
      managerRef.current?.sendStringToExecute?.('zoom\n1.25x\n');
    }
  }, []);

  const zoomOut = useCallback(() => {
    const view = managerRef.current?.curView ?? managerRef.current?.activeView;
    if (view && typeof view.zoom === 'function') {
      view.zoom(0.8);
    } else {
      managerRef.current?.sendStringToExecute?.('zoom\n0.8x\n');
    }
  }, []);

  const fitToView = useCallback(() => {
    managerRef.current?.sendStringToExecute?.('zoom\ne\n');
  }, []);

  const exportSVG = useCallback(() => {
    const manager = managerRef.current;
    const modelSpace = manager?.curDocument?.database?.tables?.blockTable?.modelSpace;
    if (!modelSpace) return null;

    const lines = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const entity of modelSpace.newIterator()) {
      const sp = entity.startPoint;
      const ep = entity.endPoint;
      if (sp && ep) {
        const x1 = Number(sp.x) || 0;
        const y1 = Number(sp.y) || 0;
        const x2 = Number(ep.x) || 0;
        const y2 = Number(ep.y) || 0;
        minX = Math.min(minX, x1, x2);
        minY = Math.min(minY, y1, y2);
        maxX = Math.max(maxX, x1, x2);
        maxY = Math.max(maxY, y1, y2);
        lines.push(`<line x1="${x1}" y1="${-y1}" x2="${x2}" y2="${-y2}" stroke="#38bdf8" stroke-width="1" />`);
      }
    }

    if (!Number.isFinite(minX)) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>';
    }

    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    const pad = Math.max(w, h) * 0.05;
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-maxY - pad} ${w + pad * 2} ${h + pad * 2}">`,
      ...lines,
      '</svg>',
    ].join('\n');
  }, []);

  return { openFile, currentView, zoomIn, zoomOut, fitToView, exportSVG, isReady, initError, managerRef };
}

export default useMLightCAD;
