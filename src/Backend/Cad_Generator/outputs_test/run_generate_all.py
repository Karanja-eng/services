import os
import sys

repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if repo_root not in sys.path:
    sys.path.insert(0, repo_root)

from engineering_system.generate import generate_all

if __name__ == "__main__":
    print("Generating all canonical outputs...", flush=True)
    res = generate_all("outputs")
    for k, v in res.items():
        print(f"  {k}: {v}", flush=True)
    print("ALL OUTPUTS GENERATED SUCCESSFULLY.", flush=True)
