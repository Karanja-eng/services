# 2026-12-20 — Backend Readiness Investigation Journal

## Scope & Constraints
- Analysis-only investigation of `src/Backend/` and frontend AI chat callers (`src/components/engineering_appp.jsx`, `src/components/BIM/Assistant/BIMAssistant.tsx`).
- No source code modified, no dependencies installed, no model weights downloaded, no tests run.
- Target runtime: Frontend + FastAPI backend on Lenovo (`port 8001`), GPU inference (`karanjaWakaba/Qwen3-VL-4B-Instruct` + LoRA/QLoRA) on Google Colab exposed via ngrok.

## Key Findings (Evidence-Based)
1. **Entry Point & Auth**: `src/Backend/main.py` (`FastAPI`, port `8001` via `start_backend_lan.bat` / `FUNDI_PORT`). No authentication middleware; `CORSMiddleware` uses `allow_origins=["*"]`. SQLAlchemy defaults to `sqlite:///./fundi_studio.db` (`src/Backend/Databases/config.py`).
2. **Phi & Qwen Legacy Route**: `phi_vision.py` is deleted (only commented-out imports remain at `src/Backend/main.py:304,315`). Replaced by `src/Backend/calculations/Atomationmodels/qwen_3_vl_4B.py`, which is also commented out in `main.py:305,309`. It currently targets local Ollama (`http://localhost:11434/api/generate`, `gemma3:1b-it-qat`) with commented-out Colab/ngrok code (`ngrok-skip-browser-warning`, `session.verify = False`, `# COLAB_FALLBACK`). Frontend `src/components/engineering_appp.jsx:139,739-743` calls `POST /qwen_model/generate_stream` with `{"text": ...}` (no images sent) and expects a raw `text/plain` stream.
3. **BIM Assistant Route**: `src/Backend/api/routers/bim_assistant.py` (`POST /api/bim/assistant`) is mounted in `main.py:654` and called by `src/components/BIM/Assistant/BIMAssistant.tsx:297`. Narrative fallback in `src/Backend/api/services/bim_assistant/narrative_handler.py` already implements an OpenAI-compatible SSE client (`_stream_qwen`) using `AI_MODEL_URL`, `AI_MODEL_API_KEY`, and `AI_MODEL_NAME`. However, `configure_model_source()` is never called in `main.py`, causing `HTTP 503` on every `/api/bim/assistant` request.
4. **CAD Generator & Tender Templates**: Canonical parametric stack is `src/Backend/Cad_Generator/engineering_system/` (`template_api.py` with 21 `SUPPORTED_MEMBERS`, `agent_tool.py`, `dataset.py`, `core/validation.py`) plus standalone generators in `src/Backend/api/routers/cad_gen_bim.py`. External `FundiStudio-template-library` referenced at `main.py:546` is absent. Static tender drawings cannot be used directly as generator templates without parameterization and `ValidationEngine` compliance.
5. **RAG Readiness**: No RAG pipeline, embedding model, or vector store exists in `src/Backend/`. `requirements.txt` contains no vector DB or embedding libraries. `documents/` is a ReportLab PDF compiler; `cad_intelligence/` and `drawing_intelligence/` store per-job extracted JSON in memory/temp dirs.

## Next
- Present the structured readiness report (Sections A–J) prioritized by BLOCKER / REQUIRED / OPTIONAL.
