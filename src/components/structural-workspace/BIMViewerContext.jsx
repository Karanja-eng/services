import React from 'react';
import { useBIMContext } from '../../context/BIMViewerContext';

// Re-export / passthrough so StructuralWorkspace uses the single app-wide
// BIMViewerProvider without creating a second ThatOpen WebGLRenderer.
export function BIMViewerProvider({ children }) {
  return <>{children}</>;
}

export function useBIMViewerContext() {
  return useBIMContext();
}

export default BIMViewerProvider;
