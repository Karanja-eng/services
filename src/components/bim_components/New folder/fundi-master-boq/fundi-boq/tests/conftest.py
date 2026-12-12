import sys
from pathlib import Path

# Backend packages are imported as `bim.boq...` (src/Backend is the import root).
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "Backend"))
