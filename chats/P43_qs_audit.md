# P43: QS Audit (READ-ONLY)

**Standard:** The English-method taking-off editor (`Timesing | Dimension | Squaring | Description`) and existing BOQ layout (`UniversalBOQ` / `BOQDashboard`) are the standard and must not be redesigned.

---

## A. Preservation (Pre-AG-UNIFY1 `447c12a` vs `HEAD` `5be6758`)

### QS File Status
- **Deleted:** `0` QS files deleted in `447c12a..HEAD`.
- **Unrouted in `src/components/engineering_appp.jsx` (commit `5be6758`):**
  - Removed imports & routes for `EnglishMethodTakeoffSheet`, `UniversalSheet`, `UniversalBOQ`, `DocumentViewer`, and all 18 `/quantity/manual/*` routes (`taking-off`, `approximate`, `boq`, `documents`, `drainage-taking-off`, `roof-taking-off`, `external-taking-off`, `septic-taking-off`, `swimming-pool-taking-off`, `basement-taking-off`, `rcc-superstructure`, `door_window`, `internal_finishes`, `electrical_plumbing`, `superstructure-takeoff`, `Underground_tank`, `substructure_works`, `staircase_takeoff`).
  - Replaced with `<Route path="/quantity/*" element={<FundiStudioShell isDark={isDark} />} />`, routing `/quantity/manual/*` via `src/bim/ModuleRegistry.ts` (`id: 'qs'`) to `ScheduleBoqView` (`mode="boq"`) + `SiblingModuleDock`.
- **Modified (theme classes only, `text-amber-500`/`amber-700` → `text-blue-600`):**
  - `src/components/BIM/Dashboard/BOQDashboard.tsx`
  - `src/components/BOQ/BOQ.jsx`
  - `src/components/takeoff2/BOQ.jsx`
  - `src/components/takeoff2/QuantityTakeoff.jsx` (already commented out in `engineering_appp.jsx` prior to AG-UNIFY1)
- **Added:** `src/bim/ModuleRegistry.ts`, `src/components/bim_studio/ScheduleBoqView.tsx`, `src/components/bim_studio/SiblingModuleDock.tsx`.

### Render & Working Status
- **Original taking-off & BOQ editors:** **UNVERIFIED** at runtime in `HEAD` because all `/quantity/manual/*` routes were replaced by `FundiStudioShell` (`ScheduleBoqView`), making them unreachable via router. Source files remain intact on disk.
- **Screenshots:**
  - Pre-unification taking-off captures exist in `chats/p40s_screens/` (e.g. `quantity_manual_external-taking-off.png`, `quantity_manual_basement-taking-off.png`, `quantity_manual_roof-taking-off.png`, `quantity_manual_septic-taking-off.png`).
  - Post-unification BOQ capture: `chats/AG-UNIFY1_evidence/gate_09_boq.png` (shows `ScheduleBoqView` inside `FundiStudioShell`, not the English-method sheet or `BOQDashboard`).
- **Git Restore Paths:**
  - Full router restore: `git checkout 447c12a -- src/components/engineering_appp.jsx`
  - Selective restore: cherry-pick the `Takeoff` imports, `QuantityTakeoffWrapper` / `ApproximateQuantitiesWrapper` / `BOQWrapper` / `DocumentViewerWrapper`, and `/quantity/manual/*` `<Route>` entries from `git show 447c12a:src/components/engineering_appp.jsx`.

---

## B. CESMM Descriptions File Analysis

- **Path:** `src/components/takeoff2/descriptions.js` (ES module JS, not JSON)
- **Size:** `371,617` bytes (`4,652` lines)
- **Structure:** Default-exported plain object `{ [categoryKey: string]: string[] }` with `222` top-level snake_case keys and `4,234` string items (`4,229` unique).
- **3 Example Records:**
  1. `contractual_requirements`: `["Contractual requirements performance bond", "Contractual requirements parent company guarantee"]`
  2. `excavation_cuttings_controlled_not_exposed`: `["Excavation for cuttings controlled and hazardous material not exposed at the Commencing Surface maximum depth not exceeding 0.25 m", "Excavation for cuttings controlled and hazardous material not exposed at the Commencing Surface maximum depth 0.25-0.5 m"]`
  3. `open_cell_block_systems`: `["Open cell block systems"]`
- **Imports & Search/Insert:**
  - `src/components/takeoff2/ExternalWorks/EnglishMethodTakeoffSheet.jsx`: eagerly runs `Object.values(descriptionsData).flat()` at module load; filters with `.toLowerCase().includes(input)` (`.slice(0, 10)`) and inserts via `onChange(desc)`.
  - `src/components/takeoff2/QuantityTakeoff.jsx`: `mockApi.searchDescriptions(query)` loops `Object.entries(descriptionsDatabase)` matching key substrings (`300ms` artificial delay).
  - `src/components/takeoff2/Door_Window/Doors&Window.jsx`: imported as `descriptionsData` (unused).
  - `src/components/takeoff2/Manhole/MainTakeoff.jsx` & `TakeoffSheet.jsx`: key lookup `descriptions[item.name]` (returns `string[] | undefined`, not a string).
- **Load-time Cost:** `88.98 ms` Node ESM import/parse; `371.6 KB` bundled + eagerly flattened in browser when `EnglishMethodTakeoffSheet` loads.
- **Quality Findings:**
  - **Duplicates:** `5` exact duplicate strings (`5` extra occurrences; e.g. `"Filling: To structures; Selected excavated material other than topsoil or rock"` ×2, `"Landscaping: Plants, stated species and size"` ×2).
  - **Missing Codes/Units:** `4,211 / 4,234` lack a CESMM item code (`[A-Z]\d{2,4}`); `2,169 / 4,234` lack an explicit unit token (`m`, `m2`, `m3`, `nr`, `kg`, `t`, etc.).
  - **Rules Mixed with Text:** `9` inline `//` comments in source (e.g. `// Tanking and Roofing also combine...`); `2,473` strings embed measurement rules/thresholds (`not exceeding`, `depth`, `thickness`, `other than`, `stated`) and `82` contain parenthetical qualifiers.
- **Proposed Indexed Schema & Lazy API:**
  - **Schema:** `{ id: string, code: string, cesmmClass: string, category: string, description: string, unit: string, ruleNotes?: string, qualifiers: string[] }`
  - **API:** `GET /api/qs/cesmm/search?q=&class=&unit=&limit=20` + `GET /api/qs/cesmm/item/{id}` (or lazy per-class JSON chunks + prebuilt inverted token index).

---

## C. Agent Readiness

- **Existing Agentic / IDE Mode Code:**
  - `src/components/engineering_appp.jsx`: `workspaceMode` toggle (`"ide" | "agentic"`).
  - `src/components/chat/AgentWorkspaceShell.jsx`: docked chat + artifact workspace.
  - `src/agent/modelAdapter.js`: `AGENT_MODES` (`development` | `real_model`), `DevelopmentModelProvider`.
  - `src/agent/toolRegistry.js`: `TOOL_SCHEMAS` + `executeTool()` (`beam_design`, `cad_draw`, `structural_analysis`, `takeoff_extract`, `boq_generate`, `document_report`).
- **RAG Endpoints (AG-RAG1):**
  - `src/Backend/api/routers/rag.py` (`prefix="/rag"`): `GET /rag/health`, `GET /rag/facets`, `POST /rag/search`, `POST /rag/context`, `GET /rag/chunk`, `GET /rag/used-by`, `GET /rag/tools`, `POST /rag/tools/run`.
  - `src/Backend/api/services/rag_tools.py`: 9 structural calculator routes; **0 QS tools**.
- **Callable QS Actions Without UI:**
  - `executeTool('takeoff_extract')` & `executeTool('boq_generate')` in `src/agent/toolRegistry.js` (hardcoded beam-only math, disconnected from `BIMStore` & `EnglishMethodTakeoffSheet`).
  - `POST /api/bim/assistant` (`COST_QUERY` read-only handler) & `buildReadOnlyAssistantSnapshot()` (`src/bim/assistantContext.ts`).
  - `POST /api/bim/qs-sync`, `GET /api/bim/boq`, `POST /api/bim/export-boq` (`src/Backend/api/routers/qs_sync.py`); `POST /api/bim/full-boq` (`src/Backend/bim/boq/router.py`, currently returns **HTTP 501** via `_unwired_boq_repo` in `src/Backend/main.py`).
- **Gaps:**
  - `search item`: No CESMM/CSMM item search tool or RAG collection endpoint.
  - `add dimension`: No tool to add/edit `Timesing | Dimension | Squaring | Description` rows.
  - `abstract`: No programmatic squaring/abstracting tool grouping dimension rows into BOQ items.
  - `build BOQ`: `QuantityEngine.computeQuantities(model)` is UI/TS-only; `toolRegistry.js` `boq_generate` is hardcoded beam mock; backend `/api/bim/full-boq` is 501 unwired.
  - `price`: No tool to look up, override, or persist rates in `rate_table.json`.
  - `diff`: `src/bim/revisions.ts` diffs `BIMModel`, but no BOQ/taking-off diff tool exists.
  - `approve`: No approval/sign-off state or tool.
  - `undo`: `BIMStore.undo()` exists for BIM elements, but no agent-callable undo or taking-off undo stack.

---

## D. QS Flow Trace (`BIM → Taking-Off → Abstract → BOQ → Rate`)

- **Wall (`WallElement`):** `BIMStore` → `DerivationScheduler.getQuantities()` → `QuantityEngine.ts`:
  - Masonry: `wall.masonry.area` (Bill E, `m2`, net of `hostedOpeningArea`) + `wall.masonry.plaster` (Bill P, `m2`, `net * sides`).
  - Concrete/Retaining: `wall.concrete.vol` (Bill D, `m3`) + `wall.concrete.formwork` (Bill D, `m2`).
- **Slab (`SlabElement`):** `QuantityEngine.ts` → `slab.concrete` (Bill D, `m3`, `polyNetArea * thickness`) + `slab.formwork` (Bill D, `m2`, non-foundation) + `slab.rebar` (Bill D, `kg`, `designSteelKg` fallback `100 kg/m3`) + `slab.screed` (Bill P, `m2`).
- **Door (`DoorElement`):** `QuantityEngine.ts` → `door.count` (Bill J, `nr`, `1` each, `rateKey: 'door_internal_flush'`); deducts opening area from host wall via `hostedOpeningArea`.
- **Breaks:**
  1. **BIM → Taking-Off:** Skipped completely; `QuantityEngine` produces `QuantityLine[]` directly without generating English-method dimension rows.
  2. **Taking-Off → Abstract → BOQ:** `EnglishMethodTakeoffSheet` + `UniversalSheet` + `UniversalBOQ` are isolated local-state components and unrouted in `HEAD`.
  3. **Rate Storage:** Static `src/Backend/bim/boq/data/rate_table.json` (`v2024.1`, Nairobi KES, `preliminaries_pct: 8.0`); no user/project rate override persistence in `QuantityEngine.ts`.
  4. **XLSX Status:** Backend `src/Backend/bim/boq/export_xlsx.py` (`build_workbook`, `openpyxl` Summary + section sheets) exists, **but** `/api/bim/full-boq/export/xlsx` returns **HTTP 501** in `src/Backend/main.py` (`_unwired_boq_repo`). Frontend `ScheduleBoqView.tsx` exports **CSV only**.

---

## E. Vitest & Build Results

- `npx vitest run src/bim --environment jsdom`:
  - **Test Files:** `30 passed | 5 failed (35)`
  - **Tests:** `244 passed | 6 failed (250)` (`quantityEngine.test.ts` passed `1/1`; failures in `fundi.test.ts` [2], `properties.test.ts` [1], `recog-structure.test.ts` [1], `recog-walls.test.ts` [1], `viewportHost.test.ts` [1])
  - **Duration:** `334.58s`
- `npm run build`:
  - **PASS** (exit code `0`, `Compiled with warnings.`, ESLint & TS warnings; `build/static/js/main.bb1ee08d.js` = `1.38 MB` gzipped).
