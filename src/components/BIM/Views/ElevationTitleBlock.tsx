import * as React from 'react';
import { drawingTitle } from './elevationDrawing';

export interface TitleBlockProps { projectName: string; directionDeg: number; scale: number }

export function ElevationTitleBlock({ projectName, directionDeg, scale }: TitleBlockProps) {
  return (
    <table aria-label="Title block">
      <tbody>
        <tr><th scope="row">Project</th><td>{projectName}</td></tr>
        <tr><th scope="row">Drawing</th><td>{drawingTitle(directionDeg, scale)}</td></tr>
        <tr><th scope="row">Scale</th><td>1:{scale}</td></tr>
        <tr><th scope="row">Units</th><td>Dimensions in mm, levels in m</td></tr>
      </tbody>
    </table>
  );
}
