import sys
import os
import traceback

repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if repo_root not in sys.path:
    sys.path.insert(0, repo_root)

from engineering_system.template_api import TemplateAPI

def test_one(member):
    print(f"Testing {member}...", flush=True)
    try:
        res = TemplateAPI.generate(member, out_dir="outputs")
        print(f"[{member}] success={res.success}, path={res.dxf_path}, errors={res.errors}", flush=True)
    except Exception as e:
        print(f"[{member}] EXCEPTION: {e}", flush=True)
        traceback.print_exc()

if __name__ == "__main__":
    m = sys.argv[1] if len(sys.argv) > 1 else "civil_manhole"
    test_one(m)
