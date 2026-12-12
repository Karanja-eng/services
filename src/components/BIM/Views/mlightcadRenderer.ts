import { AcApDocManager } from '@mlightcad/cad-simple-viewer';

export interface CadRenderer {
  render(host: HTMLElement, name: string, dxf: string): Promise<void>;
}

// The document manager is a singleton bound to the container it was created with,
// so we keep one canvas element and move it into whichever host is mounted.
let canvasHost: HTMLDivElement | null = null;

export const mlightcadRenderer: CadRenderer = {
  async render(host, name, dxf) {
    const first = !canvasHost;
    if (!canvasHost) {
      canvasHost = document.createElement('div');
      canvasHost.style.cssText = 'width:100%;height:100%';
    }
    if (canvasHost.parentElement !== host) host.replaceChildren(canvasHost);
    // If Fundi Studio already creates the manager, delete this and use AcApDocManager.instance.
    if (first) AcApDocManager.createInstance({ container: canvasHost, autoResize: true });
    const buffer = new TextEncoder().encode(dxf).buffer as ArrayBuffer;
    const ok = await AcApDocManager.instance.openDocument(name, buffer, {
      minimumChunkSize: 1000,
      readOnly: true,
    });
    if (!ok) throw new Error('MLightCAD could not open the elevation drawing');
  },
};
