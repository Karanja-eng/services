# P40-S2 Surveying / Site Claim vs Evidence Matrix

| Item | Claimed exact UI path | Works in browser? | Evidence | Fix / remaining status |
| --- | --- | --- | --- | --- |
| a) Site nav and tabs | Sidebar → `Site & Surveying` → `/surveying/site`; Map / Terrain / Investigation / Survey Grid & Exports / Calibration | NOT PROVEN | `chats/p40s_screens/site/nav-and-map.png` proves nav visibility and route screenshot; no tab interaction record | Fixed drawer close after navigation; tab/browser evidence still incomplete |
| b) Map / plot / attestation | `/surveying/site` → Map; coordinate entry; `Draw Plot`; Attest Survey; audit log | NOT PROVEN | None beyond route screenshot | Real MapLibre/Terra Draw and attestation modal exist; complete browser draw/attestation run is pending |
| c) Terrain | `/surveying/site` → Terrain; `/surveying/contouring` | NOT PROVEN | Existing source implementation only | CSV/DXF verification/report/commit/TIN/contours source exists; browser proof and screenshots pending |
| d) Grid | `/surveying/site` → Survey Grid & Exports | NOT PROVEN | None | Grid/export UI exists; downloaded-file parsing and measured-RL browser proof pending |
| e) Calibration | `/surveying/site` → Calibration | NOT PROVEN | None | 2D/vertical controls exist; real solve/save/reload proof pending |
| f) Field adapters | `/surveying` → Levelling / Traverse → `Send to Site Model` | NOT PROVEN | None | Wired to shared BIM store with provenance rules; browser proof pending |
| g) Setbacks / coverage | `/surveying/site` → Map → Setbacks & Building Footprint | NOT PROVEN | None | Controls, footprint/BIM georeference and violation UI exist; browser proof pending |
| h) BIM site layers | `/interop/cad-bim` → Right Inspector → Layers | NOT PROVEN | Existing screenshot only if historical | Per-layer toggles factory exists; current browser proof pending |
| i) Persistence | `/surveying/site` → Save `.fundi` / Import `.fundi` / Recover draft | NOT PROVEN | Existing unit test for autosave diff; no browser screenshot | Fix implemented for site autosave diff; reload/import browser proof pending |
| j) Backend | Backend Surveying/Terrain/Alignment routers | NOT PROVEN | Historical 370-passed backend smoke + 2 skipped | Surface/actual endpoint browser handling remains pending |
| k) Survey quantities | Existing surveying/earthworks routes share Site store | NOT PROVEN | None | No claim until browser route check |

**Summary: 0 PASS / 11 NOT PROVEN; `npm run e2e:site` not green.**
