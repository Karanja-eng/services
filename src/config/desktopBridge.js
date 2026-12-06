/**
 * Fundi Studio — Windows Desktop (Tauri + WebView2) IPC Bridge.
 *
 * Uses Tauri's global `window.__TAURI__.core.invoke` when running inside the
 * Windows desktop shell, and safely no-ops on Web and Android Capacitor.
 */

export function isTauriDesktop(location = {}) {
  if (typeof window !== 'undefined') {
    if (window.__TAURI_INTERNALS__ || window.__TAURI__) {
      return true;
    }
  }
  const hostname = typeof location.hostname === 'string' ? location.hostname : '';
  const protocol = typeof location.protocol === 'string' ? location.protocol : '';
  if (hostname === 'tauri.localhost' || protocol === 'tauri:') {
    return true;
  }
  return (
    typeof process !== 'undefined' &&
    process.env &&
    process.env.REACT_APP_TARGET === 'desktop'
  );
}

function getInvoke() {
  if (typeof window === 'undefined') return null;
  if (window.__TAURI__?.core?.invoke) return window.__TAURI__.core.invoke;
  if (window.__TAURI_INTERNALS__?.invoke) return window.__TAURI_INTERNALS__.invoke;
  return null;
}

async function safeInvoke(command, args = {}) {
  const invoke = getInvoke();
  if (!invoke) return null;
  return invoke(command, args);
}

export const getDesktopBackendStatus = () => safeInvoke('get_backend_status');
export const startDesktopBackend = () => safeInvoke('start_backend');
export const stopDesktopBackend = () => safeInvoke('stop_backend');
export const restartDesktopBackend = () => safeInvoke('restart_backend');
export const checkDesktopBackendHealth = (url) =>
  safeInvoke('check_backend_health', url ? { url } : {});
export const getDesktopRuntimeInfo = () => safeInvoke('get_runtime_info');
