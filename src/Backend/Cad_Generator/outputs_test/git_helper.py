import os
import subprocess

# Kill any stuck git.exe
try:
    subprocess.run(["taskkill", "/F", "/IM", "git.exe"], capture_output=True)
except Exception:
    pass

# Remove index.lock
p = ".git/index.lock"
if os.path.exists(p):
    print("Removing .git/index.lock", flush=True)
    os.remove(p)

# Run git diff --name-only to see modified tracked files
res = subprocess.run(["git", "diff", "--name-only"], capture_output=True, text=True)
print("MODIFIED FILES:\n" + res.stdout, flush=True)
