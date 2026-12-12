import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC = fs.readFileSync(path.resolve(__dirname, "../../../../../public/service-worker.js"), "utf8");

function makeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      put: async (k: any, v: Response) => { m.set(String(k), v); },
      match: async (k: any) => m.get(String(k))?.clone(),
      delete: async (k: any) => m.delete(String(k)),
      keys: async () => [...m.keys()],
    };
  };
  return { open, keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) };
}

let sw: any, online: boolean;
beforeEach(() => {
  online = true;
  const self: any = { addEventListener() {}, location: { origin: "https://app.test" }, clients: { claim() {} }, skipWaiting() {} };
  const fetchMock = async (req: Request) => {
    if (!online) throw new TypeError("network down");
    return new Response(`<svg data-url="${req.url}"/>`, { headers: { "Content-Type": "image/svg+xml" } });
  };
  new Function("self", "caches", "fetch", SRC)(self, makeCaches(), fetchMock);
  sw = self.__fundiSW;
});

const req = (v: string) => new Request(`https://app.test/api/bim/view-svg?view_id=${v}`);

describe("service worker", () => {
  it("returns the cached SVG when the network is absent", async () => {
    await sw.handleSvg(req("v1"));       // online: populates cache
    online = false;
    const res = await sw.handleSvg(req("v1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Offline-Cache")).toBe("1");
    expect(await res.text()).toContain("<svg");
  });

  it("503 when offline and drawing never cached", async () => {
    online = false;
    expect((await sw.handleSvg(req("never"))).status).toBe(503);
  });

  it("keeps only the 5 most recently viewed drawings", async () => {
    for (const v of ["a", "b", "c", "d", "e", "f", "g"]) await sw.handleSvg(req(v));
    online = false;
    expect((await sw.handleSvg(req("a"))).status).toBe(503);
    expect((await sw.handleSvg(req("b"))).status).toBe(503);
    for (const v of ["c", "d", "e", "f", "g"]) expect((await sw.handleSvg(req(v))).status).toBe(200);
  });
});
