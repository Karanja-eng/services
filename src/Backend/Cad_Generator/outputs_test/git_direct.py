import os
print("index.lock exists:", os.path.exists(".git/index.lock"))
if os.path.exists(".git/index.lock"):
    os.remove(".git/index.lock")
    print("Removed index.lock")
