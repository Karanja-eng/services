# Fundi Studio on Windows

Fundi Studio runs its frontend and FastAPI backend locally. The desktop window starts the backend automatically; the backend binds to `127.0.0.1:8001` and is not exposed to the LAN.

## One-time backend setup

From the repository root in PowerShell:

```powershell
npm run windows:setup
```

This creates `%LOCALAPPDATA%\FundiStudio\backend-venv`, installs `src\Backend\requirements.txt`, and creates the local data directory. Python 3.11+ and internet access are required for the initial dependency install. The desktop app uses this environment on subsequent starts.

## Run the full stack from the checkout

```powershell
npm run windows:dev
```

This starts FastAPI and the React development server together. If the backend health endpoint is already responding, the launcher reuses it. Press Ctrl+C to stop the processes started by the launcher.

## Build and install the Windows desktop app

```powershell
npm run windows:setup
npm run windows:build
```

The build produces the Tauri Windows installer(s) configured by `src-tauri\tauri.conf.json`. The installer includes the backend source code. After installing, launch Fundi Studio normally; Tauri starts FastAPI in the background. Backend databases, uploads, and generated files are stored under `%LOCALAPPDATA%\FundiStudio\data`, not inside the installed program directory.

The first backend start may take a few minutes while Python imports the full router set. If startup fails, open Settings → Backend Server to see the connection status and retry after correcting the reported setup issue.
