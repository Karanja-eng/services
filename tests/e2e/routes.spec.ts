/* eslint-disable testing-library/prefer-screen-queries */
import { test, expect, chromium } from '@playwright/test';
import fs from 'fs';
import path from 'path';

// Load routes from toolRegistry.js
const registryPath = path.resolve(process.cwd(), 'src/navigation/toolRegistry.js');
const registryText = fs.readFileSync(registryPath, 'utf8');
const routeMatches = [...registryText.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);
const ROUTES: string[] = Array.from(new Set([...routeMatches, '/system-check']));

// Ensure /system-check is also checked if present, but keep toolRegistry routes as primary
const CHROME_CANDIDATES = [
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findExecutable(): string | undefined {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function launchAuditBrowser() {
  return chromium.launch({
    executablePath: findExecutable(),
    headless: true,
    args: [
      '--headless=new',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ],
  });
}

const KNOWN_3D_ROUTES = new Set([
  '/visualise',
  '/interop/cad-bim',
  '/structural/workspace',
  '/structural/manual/eurocode_structural_app',
  '/structural/manual/beam',
  '/structural/manual/column',
  '/structural/manual/slabs',
  '/structural/manual/foundation',
  '/structural/manual/retaining',
  '/structural/manual/wall',
  '/structural/manual/stairs',
  '/structural/manual/steel',
  '/structural/automatic/bolt_connections',
  '/structural/automatic/weld_connections',
  '/surveying/contouring',
  '/surveying/earthworks',
  '/surveying/road-railway',
  '/surveying/site',
  '/surveying/soil-mechanics',
  '/quantity/manual/roof-taking-off',
  '/quantity/manual/septic-taking-off',
  '/quantity/manual/drainage-taking-off',
  '/quantity/manual/external-taking-off',
  '/quantity/manual/swimming-pool-taking-off',
  '/quantity/manual/basement-taking-off',
  '/quantity/manual/rcc-superstructure',
  '/quantity/manual/superstructure-takeoff',
  '/quantity/manual/substructure_works',
  '/quantity/manual/staircase_takeoff',
  '/quantity/manual/Underground_tank',
]);

interface RouteResult {
  route: string;
  loads: boolean;
  consoleErrors: number;
  pageErrors: number;
  failedRequests: number;
  webglContexts: number;
  hasCanvas: boolean;
  nonBlank3D: string;
  loadMs: number;
  status: 'PASS' | 'WARN' | 'FAIL';
  notes: string[];
}

function slugify(route: string): string {
  if (route === '/') return 'home';
  return route.replace(/^\//, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
}

test('Route matrix audit across all toolRegistry routes', async ({}, testInfo) => {
  testInfo.setTimeout(600_000);
  const baseURL = process.env.E2E_BASE_URL || 'http://localhost:3000';
  const screensDir = path.resolve(process.cwd(), 'chats/p40s_screens');
  fs.mkdirSync(screensDir, { recursive: true });

  const browser = await launchAuditBrowser();

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });

  // Track WebGL contexts accurately in the page
  await context.addInitScript(() => {
    const w = window as any;
    w.__p40sWebglContexts = new Set<any>();
    w.__p40sWebglTotalCreated = 0;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, attrs?: any) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        const nextAttrs = { ...(attrs || {}), preserveDrawingBuffer: true };
        const ctx = origGetContext.call(this, type, nextAttrs);
        if (ctx) {
          w.__p40sWebglContexts.add(ctx);
          w.__p40sWebglTotalCreated++;
          // Hook loseContext if extension is queried
          const origGetExt = ctx.getExtension?.bind(ctx);
          if (origGetExt) {
            ctx.getExtension = (name: string) => {
              const ext = origGetExt(name);
              if (name === 'WEBGL_lose_context' && ext && !ext.__p40sWrapped) {
                const origLose = ext.loseContext?.bind(ext);
                if (origLose) {
                  ext.loseContext = () => {
                    w.__p40sWebglContexts.delete(ctx);
                    return origLose();
                  };
                }
                ext.__p40sWrapped = true;
              }
              return ext;
            };
          }
        }
        return ctx;
      }
      return origGetContext.call(this, type, attrs);
    };
  });

  const page = await context.newPage();
  const results: RouteResult[] = [];
  const writeMatrix = () => {
    const passCount = results.filter((r) => r.status === 'PASS').length;
    const warnCount = results.filter((r) => r.status === 'WARN').length;
    const failCount = results.filter((r) => r.status === 'FAIL').length;
    const lines = [
      '# P40-S Playwright Route Matrix',
      '',
      `Generated: ${new Date().toISOString()}`,
      `Summary: **${passCount} PASS**, **${warnCount} WARN**, **${failCount} FAIL** (Total: ${results.length})`,
      '',
      '| Route | Loads | Console Errors | Page Errors | Failed Net | WebGL Ctx | 3D Non-Blank | Interactive ms | Status | Notes |',
      '| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | --- | --- |',
      ...results.map((r) => {
        const noteStr = r.notes.join('; ').replace(/\|/g, '\\|').slice(0, 120);
        return `| \`${r.route}\` | ${r.loads ? 'YES' : 'NO'} | ${r.consoleErrors} | ${r.pageErrors} | ${r.failedRequests} | ${r.webglContexts} | ${r.nonBlank3D} | ${r.loadMs} | **${r.status}** | ${noteStr} |`;
      }),
      '',
    ];
    fs.writeFileSync(path.resolve(process.cwd(), 'chats/P40S_matrix.md'), lines.join('\n'), 'utf8');
  };

  for (const route of ROUTES) {
    const consoleErrs: string[] = [];
    const pageErrs: string[] = [];
    const failedReqs: string[] = [];

    const onConsole = (msg: any) => {
      if (msg.type() === 'error') {
        consoleErrs.push(msg.text().slice(0, 140));
      }
    };
    const onPageError = (err: Error) => {
      pageErrs.push(err.message.slice(0, 140));
    };
    const onReqFailed = (req: any) => {
      failedReqs.push(`${req.method()} ${req.url()} (${req.failure()?.errorText || 'failed'})`);
    };
    const onResponse = (res: any) => {
      if (res.status() >= 400) {
        failedReqs.push(`${res.status()} ${res.url()}`);
      }
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('requestfailed', onReqFailed);
    page.on('response', onResponse);

    const t0 = Date.now();
    let loadMs = 0;
    let loads = false;
    const notes: string[] = [];

    try {
      await page.goto(`${baseURL}${route}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      // Measure first meaningful application content, not the later 3D render wait.
      await page.waitForFunction(
        () => {
          const r = document.getElementById('root');
          return !!r && (r.innerText.trim().length > 0 || document.querySelectorAll('canvas').length > 0);
        },
        null,
        { timeout: 15_000 }
      );
      loadMs = Date.now() - t0;
      loads = true;
    } catch (e: any) {
      loadMs = Date.now() - t0;
      notes.push(`load_err: ${e.message?.split('\n')[0] || String(e)}`);
    }

    // Let asynchronous route setup and 3D rendering complete before sampling pixels.
    await page.waitForTimeout(1200);

    // Inspect DOM, error boundary, canvases, and WebGL pixel variance
    let diagFailed = false;
    let diag = {
      hasErrorBoundary: false,
      canvasCount: 0,
      visibleCanvasCount: 0,
      webglCanvasCount: 0,
      canvasSizes: [] as string[],
      maxVariance: 0,
      activeContexts: 0,
    };
    try {
      diag = await page.evaluate(() => {
      const rootText = document.getElementById('root')?.innerText || '';
      const hasErrorBoundary =
        /something went wrong|error boundary|unexpected application error/i.test(rootText);
      const canvases = Array.from(document.querySelectorAll('canvas'));
      let maxVariance = 0;
      let visibleCanvasCount = 0;
      let webglCanvasCount = 0;
      const canvasSizes: string[] = [];

      for (const c of canvases) {
        const rect = c.getBoundingClientRect();
        canvasSizes.push(`${Math.round(rect.width)}x${Math.round(rect.height)}`);
        if (rect.width > 10 && rect.height > 10) {
          visibleCanvasCount++;
        }
        // Check if it has a WebGL context and sample pixels
        try {
          const gl =
            (c.getContext('webgl2') as WebGL2RenderingContext | null) ||
            (c.getContext('webgl') as WebGLRenderingContext | null);
          if (gl) {
            webglCanvasCount++;
            const w = c.width || 0;
            const h = c.height || 0;
            if (w > 0 && h > 0) {
              const buf = new Uint8Array(w * h * 4);
              gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
              // Compute variance against first pixel
              const r0 = buf[0], g0 = buf[1], b0 = buf[2];
              let diffPixels = 0;
              for (let i = 0; i < buf.length; i += 4) {
                const dr = Math.abs(buf[i] - r0);
                const dg = Math.abs(buf[i + 1] - g0);
                const db = Math.abs(buf[i + 2] - b0);
                if (dr + dg + db > 12) diffPixels++;
              }
              const pct = (diffPixels / (w * h)) * 100;
              if (pct > maxVariance) maxVariance = pct;
            }
          }
        } catch {
          // 2D canvas or inaccessible
        }
      }

      const w = window as any;
      // Include retained shared contexts even while their canvas is reparented.
      let activeContexts = 0;
      if (w.__p40sWebglContexts) {
        for (const ctx of w.__p40sWebglContexts) {
          if (ctx && !ctx.isContextLost()) activeContexts++;
        }
      }

      return {
        hasErrorBoundary,
        canvasCount: canvases.length,
        visibleCanvasCount,
        webglCanvasCount,
        canvasSizes,
        maxVariance: Number(maxVariance.toFixed(2)),
        activeContexts,
      };
      });
    } catch (error: any) {
      diagFailed = true;
      loads = false;
      notes.push(`diag_err: ${error.message?.split('\n')[0] || String(error)}`);
    }

    if (diag.hasErrorBoundary) {
      loads = false;
      notes.push('ErrorBoundary rendered');
    }

    const is3D = KNOWN_3D_ROUTES.has(route) || diag.webglCanvasCount > 0;
    let nonBlank3D = 'N/A';
    let screenshotFailed = false;
    if (is3D) {
      if (diag.visibleCanvasCount === 0) {
        nonBlank3D = `NO_CANVAS(${diag.canvasSizes.join(',') || 'none'})`;
      } else if (diag.maxVariance > 0.5) {
        nonBlank3D = `YES(${diag.maxVariance}%)`;
      } else {
        nonBlank3D = `BLANK(${diag.maxVariance}%)`;
      }
      // Save screenshot for every 3D route
      try {
        await page.screenshot({
          path: path.join(screensDir, `${slugify(route)}.png`),
          fullPage: false,
          animations: 'disabled',
          timeout: 15_000,
        });
      } catch (error: any) {
        screenshotFailed = true;
        notes.push(`screenshot_err: ${error.message?.split('\n')[0] || String(error)}`);
      }
    }

    let status: 'PASS' | 'WARN' | 'FAIL' = 'PASS';
    if (!loads || pageErrs.length > 0 || diag.activeContexts > 1 || screenshotFailed || diagFailed) {
      status = 'FAIL';
    } else if (is3D && !nonBlank3D.startsWith('YES')) {
      status = 'FAIL';
    } else if (consoleErrs.length > 0 || failedReqs.length > 0) {
      status = 'WARN';
    }

    if (diag.activeContexts > 1) notes.push(`webglContexts=${diag.activeContexts}`);
    if (consoleErrs.length > 0) notes.push(`console:${consoleErrs[0]}`);
    if (pageErrs.length > 0) notes.push(`pageerr:${pageErrs[0]}`);

    results.push({
      route,
      loads,
      consoleErrors: consoleErrs.length,
      pageErrors: pageErrs.length,
      failedRequests: failedReqs.length,
      webglContexts: diag.activeContexts,
      hasCanvas: diag.canvasCount > 0,
      nonBlank3D,
      loadMs,
      status,
      notes,
    });

    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('requestfailed', onReqFailed);
    page.off('response', onResponse);
    writeMatrix();
  }

  await browser.close();

  const passCount = results.filter((r) => r.status === 'PASS').length;
  const warnCount = results.filter((r) => r.status === 'WARN').length;
  const failCount = results.filter((r) => r.status === 'FAIL').length;
  writeMatrix();
  console.log(`Matrix written: ${passCount} PASS, ${warnCount} WARN, ${failCount} FAIL out of ${results.length}`);
  expect(results.length).toBeGreaterThan(40);
});

test('Structure Builder renders a generated frame in the shared 3D viewport', async () => {
  const browser = await launchAuditBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    const w = window as any;
    w.__p40sWebglContexts = new Set<WebGLRenderingContext>();
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, attrs?: any) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        const gl = getContext.call(this, type, { ...(attrs || {}), preserveDrawingBuffer: true });
        if (gl) w.__p40sWebglContexts.add(gl);
        return gl;
      }
      return getContext.call(this, type, attrs);
    };
  });

  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${process.env.E2E_BASE_URL || 'http://localhost:3000'}/structural/workspace`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  await page.locator('button:has-text("Generate Template Model")').click({ timeout: 60_000 });
  await expect(page.locator('text=/70 el/')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2_000);

  const diagnostics = await page.evaluate(() => {
    const canvas = Array.from(document.querySelectorAll('canvas')).find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      return rect.width > 100 && rect.height > 100 &&
        (candidate.getContext('webgl2') || candidate.getContext('webgl'));
    });
    if (!canvas) return { variance: 0, activeContexts: 0, canvasSize: 'none' };

    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext;
    const width = canvas.width;
    const height = canvas.height;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const background = pixels.slice(0, 3);
    let differentPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (
        Math.abs(pixels[i] - background[0]) +
        Math.abs(pixels[i + 1] - background[1]) +
        Math.abs(pixels[i + 2] - background[2]) > 12
      ) differentPixels++;
    }

    return {
      variance: (differentPixels / (width * height)) * 100,
      activeContexts: (window as any).__p40sWebglContexts
        ? Array.from((window as any).__p40sWebglContexts as Set<WebGLRenderingContext>)
            .filter((context) => !context.isContextLost()).length
        : 1,
      canvasSize: `${canvas.width}x${canvas.height}`,
    };
  });
  await page.screenshot({
    path: path.resolve(process.cwd(), 'chats/p40s_screens/structural_workspace_generated_model.png'),
    animations: 'disabled',
    timeout: 30_000,
  });

  await browser.close();
  expect(errors).toEqual([]);
  expect(diagnostics.canvasSize).not.toBe('none');
  expect(diagnostics.activeContexts).toBeLessThanOrEqual(1);
  expect(diagnostics.variance).toBeGreaterThan(0.5);
});

test('Site workspace exposes and opens its surveying tools', async () => {
  const browser = await launchAuditBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const workerErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /Worker failed to load/.test(message.text())) {
      workerErrors.push(message.text());
    }
  });
  await page.goto(`${process.env.E2E_BASE_URL || 'http://localhost:3000'}/surveying/site`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({
    path: path.resolve(process.cwd(), 'chats/p40s_screens/surveying_site_map.png'),
    animations: 'disabled',
    timeout: 30_000,
  });

  const tabs = [
    { label: 'Terrain', content: 'Automated Terrain Modeler', screenshot: 'surveying_site_terrain.png' },
    { label: 'Investigation', content: 'Geotechnical Investigation & Borehole Logs', screenshot: 'surveying_site_investigation.png' },
    { label: 'Survey Grid & Exports', content: 'Survey Grid & Field Exports', screenshot: 'surveying_site_grid.png' },
    { label: 'Calibration', content: '2D Helmert Site Calibration', screenshot: 'surveying_site_calibration.png' },
  ];

  for (const tab of tabs) {
    await page.locator('button').filter({ hasText: tab.label }).first().click({ timeout: 60_000 });
    await expect(page.locator(`text=${tab.content}`)).toBeVisible({ timeout: 60_000 });
    await page.screenshot({
      path: path.resolve(process.cwd(), `chats/p40s_screens/${tab.screenshot}`),
      animations: 'disabled',
      timeout: 30_000,
    });
  }

  await browser.close();
  expect(workerErrors).toEqual([]);
});

test('Desktop workspace mode docks the assistant without covering the engineering view', async () => {
  const browser = await launchAuditBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${process.env.E2E_BASE_URL || 'http://localhost:3000'}/structural/workspace`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });

  const main = page.locator('#fundi-main');
  const initialMainWidth = await main.evaluate((element) => element.getBoundingClientRect().width);
  await page.getByRole('button', { name: 'Agentic', exact: true }).click();

  const dock = page.getByRole('complementary', { name: 'Fundi Agentic Engineering Workspace' });
  await expect(dock).toBeVisible();
  await expect(page.getByRole('button', { name: 'Agentic', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const { mainWidth, dockLeft, mainRight, dockWidth } = await page.evaluate(() => {
    const mainElement = document.querySelector('#fundi-main');
    const dockElement = document.querySelector('[aria-label="Fundi Agentic Engineering Workspace"]');
    if (!mainElement || !dockElement) return { mainWidth: 0, dockLeft: 0, mainRight: 0, dockWidth: 0 };
    const mainRect = mainElement.getBoundingClientRect();
    const dockRect = dockElement.getBoundingClientRect();
    return {
      mainWidth: mainRect.width,
      dockLeft: dockRect.left,
      mainRight: mainRect.right,
      dockWidth: dockRect.width,
    };
  });
  expect(mainWidth).toBeLessThan(initialMainWidth);
  expect(dockWidth).toBeGreaterThan(300);
  expect(dockLeft).toBeGreaterThanOrEqual(mainRight - 1);
  await expect(
    page.getByRole('banner').getByText('Fundi Studio — Structural Workspace', { exact: true })
  ).toBeVisible();
  await page.screenshot({
    path: path.resolve(process.cwd(), 'chats/p40s_screens/agentic_workspace_dock.png'),
    animations: 'disabled',
    timeout: 30_000,
  });

  await page.getByRole('button', { name: 'IDE', exact: true }).click();
  await expect(dock).toHaveCount(0);
  await expect(main).toHaveJSProperty('offsetWidth', initialMainWidth);
  await browser.close();
});

test('Desktop assistant outputs render in the main workspace', async () => {
  const browser = await launchAuditBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    localStorage.setItem('fundi_agent_artifacts_v1', JSON.stringify([{
      id: 'test-boq',
      projectId: 'test-project',
      conversationId: 'test-conversation',
      type: 'boq',
      title: 'Test BOQ Output',
      sourceTool: 'boq_create',
      timestamp: new Date().toISOString(),
      revision: 1,
      data: {
        currency: 'KES',
        rows: [{ code: 'S-01', description: 'Test column', unit: 'm3', quantity: 1, rate: 100, amount: 100 }],
      },
      revisions: [],
      workspaceType: 'boq_editor',
      stale: false,
    }]));
  });
  const page = await context.newPage();
  await page.goto(`${process.env.E2E_BASE_URL || 'http://localhost:3000'}/`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Agentic', exact: true }).click();
  await page.getByRole('button', { name: 'Test BOQ Output' }).click();

  await expect(page.locator('#fundi-main')).toContainText('Test BOQ Output');
  await expect(page.locator('#fundi-main')).toContainText('Bill of Quantities (KES)');
  await expect(page.getByRole('complementary', { name: 'Fundi Agentic Engineering Workspace' })).toBeVisible();
  await page.screenshot({
    path: path.resolve(process.cwd(), 'chats/p40s_screens/desktop_main_output.png'),
    animations: 'disabled',
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Back to Home' }).click();
  await expect(page.getByText('What are we engineering today?')).toBeVisible();
  await browser.close();
});

test('Mobile assistant remains a full-screen overlay without desktop mode controls', async () => {
  const browser = await launchAuditBrowser();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${process.env.E2E_BASE_URL || 'http://localhost:3000'}/`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  await expect(page.getByRole('group', { name: 'Workspace mode' })).toBeHidden();
  await page.getByRole('button', { name: 'Open Fundi assistant' }).click();

  const assistant = page.getByRole('dialog', { name: 'Fundi Agentic Engineering Workspace' });
  await expect(assistant).toBeVisible();
  await expect(assistant).toHaveJSProperty('offsetWidth', 390);
  const bottomPointIsCoveredByAssistant = await page.evaluate(() => {
    const element = document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 20);
    return Boolean(element?.closest('[role="dialog"]'));
  });
  expect(bottomPointIsCoveredByAssistant).toBe(true);
  await page.screenshot({
    path: path.resolve(process.cwd(), 'chats/p40s_screens/mobile_assistant_overlay.png'),
    animations: 'disabled',
    timeout: 30_000,
  });
  await browser.close();
});
