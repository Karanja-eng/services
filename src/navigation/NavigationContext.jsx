/**
 * Phase 15 — Global Back Navigation, History Management & Android Back Button.
 *
 * Priority order when Back is triggered (header arrow, Android hardware/gesture
 * back, or Escape):
 *   1. Close active modal / dialog / confirmation (priority >= 3)
 *   2. Close open drawer / sidebar / bottom sheet / floating panel (priority 1-2)
 *   3. Exit immersive / full-screen canvas mode
 *   4. Return from an artifact workspace to its originating conversation/workspace
 *   5. Return to previous route in navigation history (or activeTool.parent)
 *   6. Root page exit policy (double-back toast / confirmation)
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getToolMeta } from './toolRegistry';

const NavigationContext = createContext(null);

export function NavigationProvider({ children }) {
  const location = useLocation();
  const navigate = useNavigate();

  const [historyStack, setHistoryStack] = useState(() => [{ path: location.pathname, label: getToolMeta(location.pathname).title }]);
  const [exitToast, setExitToast] = useState(false);

  // Refs avoid stale closures inside Capacitor/DOM event listeners
  const overlaysRef = useRef([]); // [{ id, priority, close }]
  const immersiveExitRef = useRef(null); // () => void
  const artifactExitRef = useRef(null); // () => void
  const unsavedGuardRef = useRef(null); // { hasUnsaved: () => boolean, confirm: () => Promise<boolean> }
  const lastRootBackRef = useRef(0);

  // Track route history without duplicating consecutive identical paths
  useEffect(() => {
    const path = location.pathname;
    setHistoryStack((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].path === path) return prev;
      const meta = getToolMeta(path);
      return [...prev.slice(-24), { path, label: meta.title, parent: meta.parent || '/' }];
    });
  }, [location.pathname]);

  const registerOverlay = useCallback((id, close, priority = 2) => {
    overlaysRef.current = [...overlaysRef.current.filter((o) => o.id !== id), { id, priority, close }]
      .sort((a, b) => a.priority - b.priority);
    return () => {
      overlaysRef.current = overlaysRef.current.filter((o) => o.id !== id);
    };
  }, []);

  const registerImmersiveExit = useCallback((exitFn) => {
    immersiveExitRef.current = exitFn;
    return () => {
      if (immersiveExitRef.current === exitFn) immersiveExitRef.current = null;
    };
  }, []);

  const registerArtifactExit = useCallback((exitFn) => {
    artifactExitRef.current = exitFn;
    return () => {
      if (artifactExitRef.current === exitFn) artifactExitRef.current = null;
    };
  }, []);

  const registerUnsavedGuard = useCallback((guard) => {
    unsavedGuardRef.current = guard;
    return () => {
      if (unsavedGuardRef.current === guard) unsavedGuardRef.current = null;
    };
  }, []);

  const handleBack = useCallback(async () => {
    // 1 & 2. Close topmost overlay (modals >=3 before drawers 1-2)
    if (overlaysRef.current.length > 0) {
      const top = overlaysRef.current[overlaysRef.current.length - 1];
      top.close();
      return true;
    }

    // 3. Exit immersive canvas mode
    if (immersiveExitRef.current) {
      immersiveExitRef.current();
      return true;
    }

    // 4. Return from an artifact workspace to originating conversation/workspace
    if (artifactExitRef.current) {
      artifactExitRef.current();
      return true;
    }

    // Check unsaved changes guard before leaving a route
    if (unsavedGuardRef.current?.hasUnsaved?.()) {
      const proceed = await unsavedGuardRef.current.confirm();
      if (!proceed) return false;
    }

    // 5. Return to previous route in historyStack, or fallback to tool parent
    if (historyStack.length > 1) {
      const nextStack = historyStack.slice(0, -1);
      const target = nextStack[nextStack.length - 1];
      setHistoryStack(nextStack);
      navigate(target.path);
      return true;
    }

    const currentMeta = getToolMeta(location.pathname);
    if (location.pathname !== '/') {
      navigate(currentMeta.parent || '/');
      return true;
    }

    // 6. Root page exit confirmation (double-tap back within 2s on Android)
    const now = Date.now();
    if (now - lastRootBackRef.current < 2000) {
      window.Capacitor?.Plugins?.App?.exitApp?.();
      return true;
    }
    lastRootBackRef.current = now;
    setExitToast(true);
    setTimeout(() => setExitToast(false), 2000);
    return false;
  }, [historyStack, location.pathname, navigate]);

  // Wire Capacitor Android hardware/gesture back button
  useEffect(() => {
    let capHandle = null;
    const appPlugin = typeof window !== 'undefined' ? window.Capacitor?.Plugins?.App : null;
    if (appPlugin && typeof appPlugin.addListener === 'function') {
      capHandle = appPlugin.addListener('backButton', () => {
        handleBack();
      });
    }
    const onBackButton = (e) => {
      e.preventDefault();
      handleBack();
    };
    document.addEventListener('backbutton', onBackButton);
    return () => {
      document.removeEventListener('backbutton', onBackButton);
      if (capHandle && typeof capHandle.remove === 'function') {
        capHandle.remove();
      }
    };
  }, [handleBack]);

  const previousEntry = historyStack.length > 1 ? historyStack[historyStack.length - 2] : null;

  return (
    <NavigationContext.Provider
      value={{
        handleBack,
        historyStack,
        previousEntry,
        registerOverlay,
        registerImmersiveExit,
        registerArtifactExit,
        registerUnsavedGuard,
      }}
    >
      {children}
      {exitToast && (
        <div
          role="status"
          className="fixed bottom-16 left-1/2 z-[150] -translate-x-1/2 rounded-full bg-gray-900/90 px-4 py-2 text-xs font-medium text-white shadow-lg"
        >
          Press Back again to exit Fundi Studio
        </div>
      )}
    </NavigationContext.Provider>
  );
}

export function useNavigationController() {
  return useContext(NavigationContext);
}
