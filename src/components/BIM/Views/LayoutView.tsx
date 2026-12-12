import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ViewFrame, ViewFrameProps } from '../Layout/ViewFrame';
import { BINDING_MARGIN, MARGIN, SHEETS, SheetSize, ViewRef, drawableArea, titleBlockRect } from '../Layout/layoutGeometry';
import {
  LayoutState, Sheet, addSheet, moveFrame, placeView, removeFrame, resizeFrame, setFrameScale, setSheetSize, updateSheet,
} from '../../../store/layoutSlice';

export const VIEW_MIME = 'application/x-fundi-view';
/** Call from the Navigator item's onDragStart. */
export function setViewDragData(dt: DataTransfer, view: ViewRef) {
  dt.setData(VIEW_MIME, JSON.stringify(view));
  dt.effectAllowed = 'copy';
}

export interface ProjectInfo {
  id: string; name: string; client: string; location: string;
  drawnBy?: string; checkedBy?: string; approvedBy?: string; ncaRegistrationNumber?: string;
}
/** ADAPT THIS to the real store: it is the only place the project shape is assumed. */
export const selectProject = (s: { project: ProjectInfo }) => s.project;
const selectLayout = (s: { layout: LayoutState }) => s.layout;

export const drawingNumber = (n: number) => String(n).padStart(2, '0');
export const scaleLabel = (sheet: Sheet) => {
  const set = [...new Set(sheet.frames.map((f) => f.scale))];
  return set.length === 0 ? '—' : set.length === 1 ? `1:${set[0]}` : 'AS SHOWN';
};

function TitleBlock({ sheet, project, pxPerMm }: { sheet: Sheet; project: ProjectInfo; pxPerMm: number }) {
  const r = titleBlockRect(sheet.size);
  const fields: [string, string | undefined][] = [
    ['Project Title', project.name], ['Drawing Title', sheet.title],
    ['Client Name', project.client], ['Project Location', project.location],
    ['Drawing Number', drawingNumber(sheet.number)], ['Scale', scaleLabel(sheet)],
    ['Date', sheet.date], ['Revision', sheet.revision],
    ['Drawn By', project.drawnBy], ['Checked By', project.checkedBy],
    ['Approved By', project.approvedBy], ['NCA Registration Number', project.ncaRegistrationNumber],
  ];
  return (
    <div data-testid="title-block" style={{ position: 'absolute', left: r.x * pxPerMm, top: r.y * pxPerMm, width: r.w * pxPerMm, height: r.h * pxPerMm, display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: 'repeat(6, 1fr)', border: '1px solid #000', boxSizing: 'border-box', fontSize: 2.6 * pxPerMm, color: '#000' }}>
      {fields.map(([label, value]) => (
        <div key={label} style={{ border: '0.5px solid #000', overflow: 'hidden', whiteSpace: 'nowrap', padding: '0 2px' }}>
          <b>{label}:</b> {value ?? ''}
        </div>
      ))}
    </div>
  );
}

export interface LayoutViewProps {
  pxPerMm?: number;
  renderView?: ViewFrameProps['renderView'];
  /** Touch alternative to drag-and-drop: set from a Navigator tap, then tap the sheet. */
  armedView?: ViewRef | null;
  onPlaced?: () => void;
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function LayoutView({ pxPerMm = 1, renderView, armedView, onPlaced }: LayoutViewProps) {
  const dispatch = useDispatch();
  const project = useSelector(selectProject);
  const { sheets, error } = useSelector(selectLayout);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const sheet = sheets.find((s) => s.id === activeId) ?? sheets[sheets.length - 1];

  const create = () => {
    const id = newId();
    dispatch(addSheet({ id, size: 'A1', date: today() }));
    setActiveId(id);
  };

  const place = (view: ViewRef, e: React.MouseEvent) => {
    if (!sheet) return;
    const box = e.currentTarget.getBoundingClientRect();
    const mm = (v: number) => (Number.isFinite(v) ? v / pxPerMm : 0);
    dispatch(placeView({ sheetId: sheet.id, frameId: newId(), view, x: mm(e.clientX - box.left), y: mm(e.clientY - box.top) }));
  };

  const onDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(VIEW_MIME);
    if (!raw) return;
    e.preventDefault();
    place(JSON.parse(raw) as ViewRef, e);
  };

  // The server loads the layout by id, so it must be saved before exporting.
  const exportSheet = async (format: 'pdf' | 'dxf') => {
    if (!sheet) return;
    setExportError(null);
    try {
      const res = await fetch('/api/bim/export-layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, layout_id: sheet.id, format }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail ?? `HTTP ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `drawing-${drawingNumber(sheet.number)}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(`Export failed: ${(err as Error).message}`);
    }
  };

  if (!sheet) return <button type="button" onClick={create}>New sheet</button>;

  const paper = SHEETS[sheet.size];
  const a = drawableArea(sheet.size);
  const px = (v: number) => v * pxPerMm;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <select aria-label="Sheet" value={sheet.id} onChange={(e) => setActiveId(e.target.value)}>
          {sheets.map((s) => <option key={s.id} value={s.id}>Drawing {drawingNumber(s.number)}</option>)}
        </select>
        <button type="button" onClick={create}>New sheet</button>
        <select aria-label="Sheet size" value={sheet.size} onChange={(e) => dispatch(setSheetSize({ id: sheet.id, size: e.target.value as SheetSize }))}>
          {Object.keys(SHEETS).map((k) => <option key={k}>{k}</option>)}
        </select>
        <input aria-label="Drawing title" value={sheet.title} onChange={(e) => dispatch(updateSheet({ id: sheet.id, title: e.target.value }))} />
        <input aria-label="Revision" size={3} value={sheet.revision} onChange={(e) => dispatch(updateSheet({ id: sheet.id, revision: e.target.value }))} />
        <button type="button" onClick={() => exportSheet('pdf')}>Export PDF</button>
        <button type="button" onClick={() => exportSheet('dxf')}>Export DXF</button>
      </div>
      {(error || exportError) && <div role="alert">{error || exportError}</div>}
      <div style={{ flex: 1, overflow: 'auto', background: '#6b7280', padding: 16 }}>
        <div
          data-testid="sheet"
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop}
          onClick={(e) => { if (armedView) { place(armedView, e); onPlaced?.(); } }}
          style={{ position: 'relative', width: px(paper.w), height: px(paper.h), background: '#fff' }}
        >
          <div data-testid="border" style={{ position: 'absolute', left: px(BINDING_MARGIN), top: px(MARGIN), width: px(a.right - a.left), height: px(a.bottom - a.top), border: '1px solid #000', boxSizing: 'border-box', pointerEvents: 'none' }} />
          <TitleBlock sheet={sheet} project={project} pxPerMm={pxPerMm} />
          {sheet.frames.map((f) => {
            const ids = { sheetId: sheet.id, frameId: f.id };
            return (
              <ViewFrame
                key={f.id} frame={f} pxPerMm={pxPerMm} renderView={renderView}
                onMove={(x, y) => dispatch(moveFrame({ ...ids, x, y }))}
                onResize={(w, h) => dispatch(resizeFrame({ ...ids, w, h }))}
                onSetScale={(scale) => dispatch(setFrameScale({ ...ids, scale }))}
                onRemove={() => dispatch(removeFrame(ids))}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
export default LayoutView;
