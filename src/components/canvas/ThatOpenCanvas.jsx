import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { useBIMContext } from '../../context/BIMViewerContext';

/**
 * Unified borderless ThatOpen 3D viewport wrapper for BIMViewport.
 * Consumes the single shared ThatOpen SimpleWorld from BIMViewerContext.
 */
const ThatOpenCanvas = forwardRef(function ThatOpenCanvas({ onReady }, ref) {
  const containerRef = useRef(null);
  const { components, world, ready, attachContainer } = useBIMContext();

  useEffect(() => {
    if (!ready || !containerRef.current) return undefined;
    return attachContainer(containerRef.current);
  }, [ready, attachContainer]);

  useEffect(() => {
    if (ready && components.current && world.current) {
      onReady?.(components.current, world.current);
    }
  }, [ready, components, world, onReady]);

  useImperativeHandle(ref, () => ({
    setElements() {
      // Handled reactively by ThatOpenAdapter listening to BIMCore events
    },
    resize() {
      try {
        world.current?.renderer?.resize?.();
      } catch (_) {}
    },
  }), [world]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        border: 'none',
        margin: 0,
        padding: 0,
        position: 'relative',
      }}
    />
  );
});

export default ThatOpenCanvas;
