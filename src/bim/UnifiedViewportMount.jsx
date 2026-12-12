import React, { useEffect, useRef } from 'react';
import { getViewportHost } from './ViewportHost';

export default function UnifiedViewportMount({ mode = '3d', className = '', style = {} }) {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const host = getViewportHost();
    host.setMode(mode);
    return host.mount(el);
  }, [mode]);

  return (
    <div
      ref={ref}
      className={className}
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        overflow: 'hidden',
        ...style,
      }}
    />
  );
}
