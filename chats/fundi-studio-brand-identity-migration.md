# Fundi Studio — Brand Identity and Logo Migration Journal

## 1. Task Objective
Migrate the Fundi Studio application ecosystem to the new approved brand identity:
- **Symbol**: White hammer head integrated with a flowing cyan-to-electric-blue `S` ribbon on a deep navy background (`#04112B` / `#061633`).
- **Wordmark**: `Fundi` (white) `Studio` (bright cyan `#08C8ED`), bold modern geometric sans-serif.
- **Primary Tagline**: `PRECISION AT SPEED.`
- **Secondary Descriptor**: `DESIGN . ANALYSE . BUILD`
- **Platforms**: Web application, PWA metadata/icons, Android (Capacitor `com.fundistudio.app` launcher, adaptive icon, splash screen, WebView), and Windows Desktop (Tauri v2 `src-tauri` icons & NSIS/MSI bundle).

## 2. Initial Repository State
- **Branch**: `feature/cad-bim-ifc-integration`
- **Pre-existing user changes**: Uncommitted modifications in `package.json`, `package-lock.json`, `src/Backend/...`, `src/bim/...`, `src/components/ReinforcedConcrete/...`, `src/components/Soil_mechanics/...`, `src/components/Surveying/...`, `src/components/engineering_appp.jsx`, `src/navigation/toolRegistry.js`, and untracked files in `chats/` and `src/bim/`. All pre-existing user work is preserved untouched.

## 3. Existing Branding Audit & Relevant Files Discovered
### Web & PWA (`public/`)
- `public/logo.svg`: Legacy blueprint grid + portal frame + `'F'` monogram (`#0B132B`, `#1E3A5F`, `#38BDF8`, `#2563EB`).
- `public/favicon.ico`, `public/logo192.png`, `public/logo512.png`: Legacy raster icons.
- `public/index.html`: References `favicon.ico`, `logo.svg`, `logo192.png`, `manifest.json`, `theme-color="#1E3A5F"`.
- `public/manifest.json`: Primary CRA manifest (`theme_color: "#1E3A5F"`, `background_color: "#0B132B"`).
- `public/manifest.webmanifest`: Secondary BIM mobile manifest referencing missing `/icons/fundi-192.png`, `/icons/fundi-512.png`, `/icons/fundi-maskable-512.png` with `theme_color: "#0b5cad"`.
- `public/offline.html`: Offline fallback page.

### Frontend (`src/`)
- `src/assets/`: Contained only `profile.jpg`; no `branding/` directory.
- `src/theme/tokens.js`, `src/theme/theme.css`, `src/index.css`: Legacy `#0B132B` / `#070D1E` / `#F59E0B` tokens.
- `src/components/engineering_appp.jsx`:
  - `WorkspaceSuspenseFallback` (line 128): Amber spinner, no brand logo.
  - Main `<header>` (line 919): `<Building2>` + `Fundi` text.
  - Desktop `<footer>` (line 1125): `Fundi Engineering Suite v2.0`.
- `src/components/structural-workspace/TopAppBar.jsx` (line 42): `FS` blue badge + `Fundi Studio`.
- `src/components/structural-workspace/MobileWorkspaceShell.jsx` (line 28): `FS` blue badge.
- `src/components/components/ChatPage.jsx` (line 660): `Fundi Studio · Agent workspace` pill with amber dot.
- `src/components/components/Sidebar.jsx` (line 142): `LayoutGrid` + `Workspace` drawer header.
- `src/components/chat/AgentWorkspaceShell.jsx` (line 99): `MessageSquare` + `Fundi Engineering Workspace`.
- `src/components/Drawing_Components/Columns_Beams/ColumnsBeamsApp.jsx` (line 83): `Fundi Engineering Suite · 2026`.
- **Authentication / Login**: Not applicable (no login/registration screens exist in the repository).
- **Old Tagline ("Engineer Better.")**: Not present in `src/` or `public/`.

### Android (`android/`)
- Package: `com.fundistudio.app` (`capacitor.config.json`, `android/app/build.gradle`).
- `android/app/src/main/res/values/ic_launcher_background.xml`: `#0B132B`.
- `android/app/src/main/res/drawable/ic_launcher_foreground.xml` & `drawable-v24/ic_launcher_foreground.xml`: Legacy blueprint + `'F'` monogram vector drawable.
- `android/app/src/main/res/mipmap-{hdpi,mdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher*.png`: Legacy raster launcher icons.
- `android/app/src/main/res/drawable*/splash.png` (11 files across `drawable`, `drawable-land-*`, `drawable-port-*`): Legacy splash screens.

### Windows Desktop (`src-tauri/`)
- Tauri v2 (`@tauri-apps/cli` `^2.13.0`), `src-tauri/tauri.conf.json` (`targets: ["nsis", "msi"]`).
- `src-tauri/icons/`: `icon.ico`, `icon.icns`, `icon.png`, `32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png`, `Square*Logo.png`, `StoreLogo.png`.

## 4. Implementation Log
- Audit completed. Proceeding to create canonical SVG brand assets in `src/assets/branding/` and `public/branding/`.
