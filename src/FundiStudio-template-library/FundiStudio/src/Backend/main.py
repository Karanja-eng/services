"""FundiStudio Backend — FastAPI app entry point."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from api.cad_ifc import router as cad_ifc_router
from api.templates import router as templates_router

app = FastAPI(title="Fundi Studio API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(cad_ifc_router, prefix="/api/cad-ifc", tags=["cad-ifc"])
app.include_router(templates_router, prefix="/api/templates", tags=["templates"])

@app.get("/health")
def health():
    return {"status": "ok", "service": "fundi-studio"}
