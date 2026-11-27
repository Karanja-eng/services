import { useEffect, useRef } from "react";

/**
 * Edge right-swipe to open mobile sidebar and left-swipe to close it.
 * Ignores multi-touch and gestures originating inside CAD/BIM/chart canvases.
 */
export function useSwipeSidebar({ isOpen, onOpen, onClose, edgePx = 28 }) {
  const startRef = useRef(null);

  useEffect(() => {
    const isCanvasTarget = (target) => {
      if (!target || typeof target.closest !== "function") return false;
      return Boolean(
        target.closest(
          "canvas, .konvajs-content, .recharts-wrapper, [data-canvas-interactive='true']"
        )
      );
    };

    const onTouchStart = (e) => {
      if (e.touches.length !== 1) {
        startRef.current = null;
        return;
      }
      const t = e.touches[0];
      if (!isOpen) {
        if (t.clientX > edgePx || isCanvasTarget(e.target)) return;
      }
      startRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
    };

    const onTouchEnd = (e) => {
      if (!startRef.current || e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - startRef.current.x;
      const dy = Math.abs(t.clientY - startRef.current.y);
      const dt = Date.now() - startRef.current.time;
      startRef.current = null;

      if (dt > 500 || dy > 48) return;
      if (!isOpen && dx > 56) onOpen();
      else if (isOpen && dx < -56) onClose();
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [isOpen, onOpen, onClose, edgePx]);
}
