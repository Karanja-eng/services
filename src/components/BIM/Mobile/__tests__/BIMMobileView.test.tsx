import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor, cleanup } from "@testing-library/react";
import BIMMobileView, { pinchTransform, toSvgPoint, parseViewBox } from "../BIMMobileView";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -3000 5000 3000"><g transform="scale(1,-1)"></g></svg>';
const groups = [{ id: "floors", label: "Floors", items: [
  { id: "v1", name: "Ground Floor", type: "floor", storeyId: "s0" },
  { id: "v2", name: "First Floor", type: "floor", storeyId: "s1" }] }];

function pe(type: string, id: number, x: number, y: number) { return { pointerId: id, clientX: x, clientY: y, bubbles: true } as any; }

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).includes("view-svg") ? new Response(SVG, { status: 200 }) : new Response("[]", { status: 200 })));
  vi.stubGlobal("WebSocket", class { close() {} } as any);
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

async function openDrawing() {
  render(<BIMMobileView projectId="p1" groups={groups} author="joseph" />);
  fireEvent.click(screen.getByText(/Floors/)); fireEvent.click(screen.getByText("Ground Floor"));
  await waitFor(() => expect(document.querySelector(".bim-svg-host svg")).toBeTruthy());
  return screen.getByTestId("stage");
}

describe("pinch-zoom", () => {
  it("pure: scale about centroid keeps the centroid point fixed", () => {
    const c = { x: 200, y: 150 };
    const t = pinchTransform({ scale: 1, tx: 0, ty: 0 }, 100, 200, c, c);
    expect(t.scale).toBe(2);
    expect(c.x * t.scale + t.tx - (c.x * 2 - 200)).toBeCloseTo(0); // point under centroid unchanged: (c - tx)/s == c
    expect((c.x - t.tx) / t.scale).toBeCloseTo(c.x);
  });

  it("gesture updates the SVG scale", async () => {
    const stage = await openDrawing();
    const layer = screen.getByTestId("transform-layer");
    expect(layer.dataset.scale).toBe("1");
    fireEvent.pointerDown(stage, pe("pointerdown", 1, 180, 150));
    fireEvent.pointerDown(stage, pe("pointerdown", 2, 220, 150));
    fireEvent.pointerMove(stage, pe("pointermove", 1, 140, 150));
    fireEvent.pointerMove(stage, pe("pointermove", 2, 260, 150));
    expect(Number(layer.dataset.scale)).toBeGreaterThan(2.5);
    expect(layer.style.transform).toContain("scale(");
  });

  it("double-tap zooms to 150%", async () => {
    const stage = await openDrawing();
    for (let i = 0; i < 2; i++) { fireEvent.pointerDown(stage, pe("d", 1, 100, 100)); fireEvent.pointerUp(stage, pe("u", 1, 100, 100)); }
    expect(screen.getByTestId("transform-layer").dataset.scale).toBe("1.5");
  });
});

describe("markup + navigation", () => {
  it("long-press opens pin draft and stores the SVG point on save", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const stage = await openDrawing();
    fireEvent.pointerDown(stage, pe("d", 1, 200, 150));
    await act(async () => { vi.advanceTimersByTime(600); });
    fireEvent.change(screen.getByPlaceholderText("Comment"), { target: { value: "Crack in slab" } });
    fireEvent.click(screen.getByText("Add pin"));
    const post = (fetch as any).mock.calls.find((c: any[]) => c[0] === "/api/bim/markup" && c[1]?.method === "POST");
    const body = JSON.parse(post[1].body);
    expect(body).toMatchObject({ view_id: "v1", type: "pin", text: "Crack in slab", resolved: false });
    const [vx, vy, vw, vh] = parseViewBox(SVG)!; const p = toSvgPoint(200, 150, [vx, vy, vw, vh], 400, 300);
    expect(body.geometry).toBe(`M${Math.round(p.x * 100) / 100} ${Math.round(p.y * 100) / 100}`);
    vi.useRealTimers();
  });

  it("swipe left goes to next view", async () => {
    const stage = await openDrawing();
    fireEvent.pointerDown(stage, pe("d", 1, 300, 150)); fireEvent.pointerMove(stage, pe("m", 1, 180, 150)); fireEvent.pointerUp(stage, pe("u", 1, 180, 150));
    await waitFor(() => expect((fetch as any).mock.calls.some((c: any[]) => String(c[0]).includes("view_id=v2"))).toBe(true));
  });

  it("shows offline banner when SW serves cached copy", async () => {
    (fetch as any).mockImplementation(async () => new Response(SVG, { headers: { "X-Offline-Cache": "1" } }));
    await openDrawing();
    expect(screen.getByText("Offline — showing cached version")).toBeTruthy();
  });
});
