# P40-S Playwright Route Matrix

Generated: 2026-12-19T15:09:28.938Z
Summary: **0 PASS**, **0 WARN**, **4 FAIL** (Total: 4)

| Route | Loads | Console Errors | Page Errors | Failed Net | WebGL Ctx | 3D Non-Blank | Interactive ms | Status | Notes |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | --- | --- |
| `/` | NO | 0 | 0 | 0 | 0 | N/A | 58906 | **FAIL** | load_err: page.goto: Timeout 30000ms exceeded.; diag_err: page.evaluate: Execution context was destroyed, most likely be |
| `/structural/manual/beam` | NO | 0 | 0 | 3 | 0 | NO_CANVAS(none) | 3828 | **FAIL** | load_err: page.goto: Navigation to "http://127.0.0.1:3000/structural/manual/beam" is interrupted by another navigation t |
| `/structural/manual/slabs` | NO | 0 | 0 | 1 | 0 | NO_CANVAS(none) | 30196 | **FAIL** | load_err: page.goto: Timeout 30000ms exceeded.; screenshot_err: page.screenshot: Timeout 15000ms exceeded. |
| `/structural/manual/column` | NO | 0 | 0 | 1 | 0 | NO_CANVAS(none) | 58809 | **FAIL** | load_err: page.goto: Timeout 30000ms exceeded.; screenshot_err: page.screenshot: Timeout 15000ms exceeded. |

## Focused current Chromium verification — 2026-12-19

The rows above are a partial historical full-matrix attempt, not a current full-route verdict. Focused Playwright run after the latest desktop-targeted frontend build: **2 passed**. The tests below do not collect full route TTI or every network/console metric.

| Route | Loads | Console / worker errors | Failed network | WebGL contexts | 3D pixels | Screenshot | Status |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| `/structural/workspace` | YES | Page errors: 0; console count not sampled | Not sampled | <=1 | PASS (>0.5% full-buffer variance) | `chats/p40s_screens/structural_workspace_generated_model.png` | **PASS** |
| `/surveying/site` | YES; all five tabs opened | MapLibre worker errors: 0 | Not sampled | Not sampled in focused test | N/A | Map, Terrain, Investigation, Grid, Calibration screenshots saved | **PASS** |

## Windows desktop build/start — 2026-12-20

| Check | Result | Evidence / caveat |
| --- | --- | --- |
| `npm run desktop:build` | PASS | Exit 0; release executable and MSI/NSIS bundles produced |
| Launch executable | PASS | Process remained alive with window title `Fundi Studio — Engineering Suite` |
| Startup UI | BLOCKED | `chats/p40s_screens/windows_desktop_app.png` shows the expanded engineering-prompt overlay covering most of Home; Chromium Home does not reproduce it. The discrepancy is unresolved. |

## Focused workspace UX verification — 2026-12-20

These are focused desktop/mobile shell checks, not route-matrix rows. Ran against the rebuilt desktop frontend in Chromium; screenshots are saved under `chats/p40s_screens/`.

| Check | Result | Evidence |
| --- | --- | --- |
| Desktop Agentic mode docks chat beside the engineering workspace | PASS | Main area remains visible; dock geometry and IDE/Agentic switching pass; `agentic_workspace_dock.png` |
| Generated BOQ artifact renders in the central work area | PASS | Browser sees the BOQ heading and table; `desktop_main_output.png` |
| Mobile assistant remains full-screen and covers bottom navigation | PASS | 390px viewport, full-width dialog, bottom viewport hit-test resolves to assistant; `mobile_assistant_overlay.png` |

The rebuilt frontend completed with exit 0. The native Tauri rebuild and launch results are recorded below. The complete 56-route matrix remains incomplete.

## Windows native rebuild after UX changes — 2026-12-20

| Check | Result | Evidence / caveat |
| --- | --- | --- |
| `npm run desktop:build` | PASS | Exit 0; release EXE, MSI and NSIS bundles produced. First attempt was blocked by the old executable still running; after stopping that exact process, retry succeeded. |
| Fresh executable launch | PASS | Process remained alive; window title `Fundi Studio — Engineering Suite`. |
| Startup UI | WARN | `chats/p40s_screens/windows_desktop_after_ux.png` shows Home, collapsed composer and right assistant dock; dock content is clipped at the right edge in the native capture and needs Windows sizing/scaling follow-up. |

This confirms the Windows package builds and starts, not that every route or native layout is fully verified.
