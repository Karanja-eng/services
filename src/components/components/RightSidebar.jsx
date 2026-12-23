import React, { useEffect, useState } from "react";
import { Settings, Sun, Moon, X, Server, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import { API_BASE, API_SOURCE_DETAIL, setRuntimeApiBase } from "../../config/runtime";
import {
  getDesktopBackendStatus,
  isTauriDesktop,
  restartDesktopBackend,
  startDesktopBackend,
} from "../../config/desktopBridge";

const RightSidebar = ({ isOpen, onClose, isDark, toggleTheme }) => {
  const [serverUrl, setServerUrl] = useState(API_BASE);
  const [connStatus, setConnStatus] = useState(null); // null | 'testing' | 'ok' | 'error'
  const [connMsg, setConnMsg] = useState("");
  const [lastSuccessAt, setLastSuccessAt] = useState(null);
  const [lastError, setLastError] = useState("");
  const [desktopBackend, setDesktopBackend] = useState(null);
  const [desktopBackendAction, setDesktopBackendAction] = useState(false);
  const isDesktop = isTauriDesktop();

  useEffect(() => {
    if (!isDesktop || !isOpen) return undefined;
    let active = true;
    const refreshStatus = async () => {
      try {
        const status = await getDesktopBackendStatus();
        if (active && status) setDesktopBackend(status);
      } catch (error) {
        if (active) {
          setDesktopBackend((current) => ({
            ...current,
            status: "error",
            lastError: `Could not read the desktop backend status: ${error.message}`,
          }));
        }
      }
    };
    refreshStatus();
    const timer = window.setInterval(refreshStatus, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isDesktop, isOpen]);

  const runDesktopBackendAction = async (action) => {
    setDesktopBackendAction(true);
    try {
      const status = await action();
      if (status) setDesktopBackend(status);
    } catch (error) {
      setDesktopBackend((current) => ({
        ...current,
        status: "error",
        lastError: error.message,
      }));
    } finally {
      setDesktopBackendAction(false);
    }
  };

  const testConnection = async (targetUrl = serverUrl) => {
    const clean = (targetUrl || "").trim().replace(/\/+$/, "");
    if (!clean) return;
    setConnStatus("testing");
    setConnMsg("Testing connection…");
    setLastError("");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const res = await fetch(`${clean}/health`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setConnStatus("ok");
      setLastSuccessAt(new Date().toLocaleTimeString());
      setConnMsg(`Connected to ${clean}`);
    } catch (err) {
      const msg = err.name === "AbortError" ? "Request timed out (6s)" : err.message;
      setConnStatus("error");
      setLastError(msg);
      setConnMsg(`Cannot reach ${clean}: ${msg}`);
    } finally {
      clearTimeout(timer);
    }
  };

  const handleSaveServer = () => {
    setRuntimeApiBase(serverUrl);
    window.location.reload();
  };
  return (
    <>
      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-[2px] z-[60]"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        aria-hidden={!isOpen}
        inert={!isOpen}
        className={`fixed top-0 right-0 h-full w-80 bg-white/95 dark:bg-[#0B132B]/95 backdrop-blur-xl border-l border-gray-200 dark:border-[#1E305C] z-[70] transform transition-transform duration-300 ease-in-out ${isOpen ? "translate-x-0" : "translate-x-full"} shadow-2xl flex flex-col`}
      >
        <div className="flex items-center justify-between p-5 border-b border-gray-200 dark:border-[#1E305C] shrink-0">
          <h2 className="text-xl font-semibold text-gray-800 dark:text-white flex items-center gap-2">
            <Settings size={22} className="text-blue-600 dark:text-blue-400" />
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-[#162344] text-gray-500 dark:text-gray-400 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500"
            aria-label="Close settings"
          >
            <X size={24} />
          </button>
        </div>

        <div className="p-5 space-y-8 overflow-y-auto flex-1">
          {/* Theme Settings */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
              Appearance
            </h3>
            <div className="flex items-center justify-between p-4 bg-gray-50 dark:bg-[#111C38] rounded-2xl border border-gray-100 dark:border-[#1E305C]">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-lg ${isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-100 text-blue-600'}`}>
                  {isDark ? <Moon size={18} /> : <Sun size={18} />}
                </div>
                <span className="text-sm font-medium text-gray-700 dark:text-gray-200">
                  Dark Mode
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isDark}
                aria-label="Dark mode"
                onClick={toggleTheme}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${isDark ? "bg-blue-600" : "bg-gray-300"}`}
              >
                <span
                  className={`${isDark ? "translate-x-6" : "translate-x-1"} inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-sm`}
                />
              </button>
            </div>
          </div>

          {/* Backend Server Connection (essential for Android / LAN) */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
              <Server size={13} />
              Backend Server
            </h3>
            <div className="p-4 bg-gray-50 dark:bg-[#111C38] rounded-2xl border border-gray-100 dark:border-[#1E305C] space-y-3">
              {isDesktop && (
                <div className="space-y-2 rounded-lg border border-gray-200 bg-white p-3 dark:border-[#1E305C] dark:bg-[#0B132B]" aria-live="polite">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold">Desktop backend</span>
                    <span className={`font-medium ${
                      desktopBackend?.status === "running"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : desktopBackend?.status === "error"
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-blue-600 dark:text-blue-400"
                    }`}>
                      {desktopBackend?.status || "checking"}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    {desktopBackend?.apiBase || "http://127.0.0.1:8001"}
                    {desktopBackend?.pid ? ` · PID ${desktopBackend.pid}` : ""}
                  </p>
                  {desktopBackend?.lastError && (
                    <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                      {desktopBackend.lastError}
                    </p>
                  )}
                  {desktopBackend?.recentLogs?.length > 0 && (
                    <pre className="max-h-24 overflow-auto whitespace-pre-wrap text-[10px] text-gray-500 dark:text-gray-400">
                      {desktopBackend.recentLogs.slice(-4).join("\n")}
                    </pre>
                  )}
                  <button
                    type="button"
                    disabled={desktopBackendAction}
                    onClick={() => runDesktopBackendAction(
                      desktopBackend?.status === "running" ? restartDesktopBackend : startDesktopBackend,
                    )}
                    className="rounded-md border border-gray-300 px-2.5 py-1.5 text-[11px] font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-[#1E305C] dark:text-slate-200 dark:hover:bg-[#162344]"
                  >
                    {desktopBackendAction ? "Starting…" : desktopBackend?.status === "running" ? "Restart backend" : "Start backend"}
                  </button>
                </div>
              )}
              <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed">
                {API_SOURCE_DETAIL}
              </p>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://192.168.1.x:8001"
                className="w-full rounded-lg border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#0B132B] px-3 py-2 text-xs font-mono text-gray-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              />
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setServerUrl("http://10.0.2.2:8001")}
                  className="rounded-md bg-gray-200 dark:bg-[#162344] px-2 py-1 text-[10px] font-medium text-gray-700 dark:text-slate-300 hover:bg-gray-300 dark:hover:bg-[#1E305C]"
                >
                  Emulator (10.0.2.2)
                </button>
                <button
                  type="button"
                  onClick={() => { setServerUrl("http://127.0.0.1:8001"); testConnection("http://127.0.0.1:8001"); }}
                  className="rounded-md bg-gray-200 dark:bg-[#162344] px-2 py-1 text-[10px] font-medium text-gray-700 dark:text-slate-300 hover:bg-gray-300 dark:hover:bg-[#1E305C]"
                >
                  Termux / USB (127.0.0.1)
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    for (const candidate of ["http://127.0.0.1:8001", "http://10.0.2.2:8001"]) {
                      try {
                        const c = new AbortController();
                        const t = setTimeout(() => c.abort(), 2000);
                        const r = await fetch(`${candidate}/health`, { signal: c.signal });
                        clearTimeout(t);
                        if (r.ok) {
                          setServerUrl(candidate);
                          setConnStatus("ok");
                          setLastSuccessAt(new Date().toLocaleTimeString());
                          setConnMsg(`Detected backend at ${candidate}`);
                          return;
                        }
                      } catch { /* try next */ }
                    }
                    setConnStatus("error");
                    setConnMsg("No local Termux or Emulator backend responded on port 8001.");
                  }}
                  className="rounded-md bg-blue-600/15 text-blue-600 dark:text-blue-400 px-2 py-1 text-[10px] font-semibold hover:bg-blue-600/25"
                >
                  Auto-Detect
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => testConnection()}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-gray-300 dark:border-[#1E305C] px-2.5 py-1.5 text-xs font-semibold text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-[#162344]"
                >
                  <RefreshCw size={12} className={connStatus === "testing" ? "animate-spin" : ""} />
                  Test
                </button>
                <button
                  type="button"
                  onClick={handleSaveServer}
                  className="flex-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Save &amp; Apply
                </button>
              </div>
              {connMsg && (
                <div className={`flex items-start gap-1.5 text-[11px] ${connStatus === "ok" ? "text-emerald-500" : connStatus === "error" ? "text-rose-400" : "text-slate-400"}`}>
                  {connStatus === "ok" ? <CheckCircle2 size={13} className="shrink-0 mt-0.5" /> : connStatus === "error" ? <AlertTriangle size={13} className="shrink-0 mt-0.5" /> : null}
                  <span className="break-all">{connMsg}</span>
                </div>
              )}
              <div className="pt-2 border-t border-gray-200 dark:border-[#1E305C] space-y-1 text-[10px] text-gray-500 dark:text-slate-400">
                <div className="flex justify-between gap-2"><span>Active URL:</span><span className="font-mono truncate">{API_BASE}</span></div>
                <div className="flex justify-between gap-2"><span>Status:</span><span className="font-semibold uppercase">{connStatus || "idle"}</span></div>
                <div className="flex justify-between gap-2"><span>Last Health Check:</span><span>{lastSuccessAt || "—"}</span></div>
                <div className="flex justify-between gap-2"><span>Auth Mode:</span><span>Local / LAN Session</span></div>
                {lastError && <div className="text-rose-400 break-all">Last Error: {lastError}</div>}
              </div>
            </div>
          </div>
        </div>

        <div className="p-5 border-t border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-[#0B132B]/50">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-3 px-4 bg-gray-200 dark:bg-[#111C38] hover:bg-gray-300 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-medium rounded-xl transition-colors"
          >
            Close Settings
          </button>
        </div>
      </div>
    </>
  );
};

export default RightSidebar;
