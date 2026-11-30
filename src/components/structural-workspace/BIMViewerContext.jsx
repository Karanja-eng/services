import React, { createContext, useContext, useRef } from 'react';
import { useBIMViewer } from '../bim_components/useBIMViewer';

const BIMViewerContext = createContext(null);

export function BIMViewerProvider({ children }) {
  const containerRef = useRef(null);
  const bim = useBIMViewer(containerRef);

  return (
    <BIMViewerContext.Provider value={bim}>
      {children}
      <div ref={containerRef} className="hidden" aria-hidden="true" />
    </BIMViewerContext.Provider>
  );
}

export function useBIMViewerContext() {
  return useContext(BIMViewerContext);
}

export default BIMViewerContext;
