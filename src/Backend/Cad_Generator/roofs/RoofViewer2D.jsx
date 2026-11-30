/**
 * RoofViewer2D.jsx — React component for 2D roof cross-section via Konva
 *
 * Standalone prototype. Requires:
 *   - react
 *   - react-konva
 *   - konva
 *
 * Import roofGeometry.js for the geometry engine.
 * This component owns NO engineering logic — it is a pure renderer.
 */

import React, { useState, useCallback, useMemo } from "react";
import { Stage, Layer, Line, Rect, Text, Arrow } from "react-konva";
import {
  createDefaultModel,
  updateModelParameter,
  generateKonvaShapes,
  validateModel,
  SPAN_LIMITS,
  COVERING_MIN_PITCH,
} from "./roofGeometry.js";

// ---------------------------------------------------------------------------
// Layer colour mapping (matches DXF layers)
// ---------------------------------------------------------------------------
const LAYER_COLORS = {
  STRUCTURE:    "#ffffff",
  WALL_PLATE:   "#c8a000",
  RAFTER:       "#ffffff",
  RIDGE:        "#ffd700",
  PURLIN:       "#00ff00",
  COLLAR:       "#00ff88",
  CEILING_JOIST:"#00bfff",
  STRUT:        "#ff00ff",
  EAVES:        "#888800",
  BATTEN:       "#006600",
  DIMENSIONS:   "#888888",
  ANNOTATIONS:  "#cccccc",
};

// ---------------------------------------------------------------------------
// Shape renderer — maps geometry descriptors to Konva components
// ---------------------------------------------------------------------------
function KonvaShape({ shape }) {
  const { type, konvaProps, id } = shape;
  switch (type) {
    case "Line":
      return <Line key={id} {...konvaProps} />;
    case "Rect":
      return <Rect key={id} {...konvaProps} />;
    case "Text":
      return <Text key={id} {...konvaProps} />;
    case "Arrow":
      return <Arrow key={id} {...konvaProps} />;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Parameter control row
// ---------------------------------------------------------------------------
function ParamControl({ label, value, min, max, step = 1, unit, onChange }) {
  return (
    <div style={{ display: "flex", alignItems: "center", marginBottom: 8, gap: 8 }}>
      <label style={{ width: 180, fontSize: 13, color: "#ccc" }}>{label}</label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: 140 }}
      />
      <span style={{
        width: 80, textAlign: "right", fontSize: 13,
        color: "#4FC3F7", fontFamily: "monospace"
      }}>
        {value} {unit}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Validation badge
// ---------------------------------------------------------------------------
function ValidationPanel({ validation }) {
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{
        fontWeight: "bold", fontSize: 13, marginBottom: 6,
        color: validation.status === "valid" ? "#4CAF50" :
               validation.status === "warnings" ? "#FF9800" : "#f44336"
      }}>
        ▶ Validation: {validation.status.toUpperCase()}
      </div>
      {validation.checks && validation.checks.map((c, i) => (
        <div key={i} style={{
          fontSize: 12,
          color: c.result === "pass" ? "#4CAF50" :
                 c.result === "warning" ? "#FF9800" : "#f44336",
          marginBottom: 3,
        }}>
          [{c.result.toUpperCase()}] {c.message}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Geometry info panel
// ---------------------------------------------------------------------------
function GeometryPanel({ geometry }) {
  const fields = [
    ["Span", geometry.span_mm, "mm"],
    ["Rise", geometry.rise_mm, "mm"],
    ["Pitch", geometry.pitch_deg, "°"],
    ["Rafter length", geometry.rafter_length_mm, "mm"],
    ["Rafter + eaves", geometry.rafter_total_with_eaves_mm, "mm"],
    ["Eaves projection", geometry.eaves_projection_mm, "mm"],
    ["Batten gauge", geometry.batten_gauge_mm, "mm"],
    ["Building length", geometry.building_length_mm, "mm"],
  ];
  return (
    <div style={{ fontSize: 12, fontFamily: "monospace", color: "#aaa" }}>
      <div style={{ fontWeight: "bold", color: "#4FC3F7", marginBottom: 6 }}>
        ▶ Geometry
      </div>
      {fields.map(([label, val, unit]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", marginBottom: 2 }}>
          <span style={{ color: "#888" }}>{label}</span>
          <span style={{ color: "#fff" }}>{typeof val === "number" ? val.toFixed(1) : val} {unit}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main 2D viewer component
// ---------------------------------------------------------------------------
export default function RoofViewer2D({ initialModel = null }) {
  const [model, setModel] = useState(() => initialModel || createDefaultModel());
  const [selectedLayer, setSelectedLayer] = useState(null);
  const [showBattens, setShowBattens] = useState(true);

  // Konva canvas size
  const CANVAS_W = 900;
  const CANVAS_H = 600;

  // Auto-scale to fit span on canvas
  const scale = useMemo(() => {
    const maxDim = Math.max(model.geometry.span_mm, model.geometry.rise_mm + 500);
    return Math.min(0.12, (CANVAS_W * 0.6) / maxDim);
  }, [model.geometry.span_mm, model.geometry.rise_mm]);

  const originX = useMemo(() => CANVAS_W * 0.15 + model.geometry.eaves_projection_mm * scale, [
    model.geometry.eaves_projection_mm, scale
  ]);
  const originY = CANVAS_H * 0.65;

  // Generate Konva shapes from model
  const shapes = useMemo(() => generateKonvaShapes(model, {
    scale,
    originX,
    originY,
    showBattens,
  }), [model, scale, originX, originY, showBattens]);

  // Filter by selected layer
  const visibleShapes = selectedLayer
    ? shapes.filter(s => s.layer === selectedLayer)
    : shapes;

  // Parameter change handler
  const handleParam = useCallback((path, value) => {
    setModel(prev => updateModelParameter(prev, path, value));
  }, []);

  const roofTypeOptions = [
    { value: "lean_to",       label: "Lean-to (≤2400mm)" },
    { value: "couple",        label: "Couple (≤3600mm)" },
    { value: "closed_couple", label: "Closed Couple (≤4800mm)" },
    { value: "collar_beam",   label: "Collar Beam (≤5500mm)" },
    { value: "purlin_double", label: "Double/Purlin (≤7200mm)" },
    { value: "trussed_rafter",label: "Trussed Rafter (≤11000mm)" },
  ];

  return (
    <div style={{
      display: "flex",
      background: "#1a1a2e",
      color: "#fff",
      fontFamily: "sans-serif",
      minHeight: "100vh",
      padding: 16,
      gap: 16,
    }}>
      {/* Left panel: controls */}
      <div style={{ width: 280, flexShrink: 0 }}>
        <h2 style={{ fontSize: 16, color: "#4FC3F7", marginBottom: 16 }}>
          Roof Detailing Engine
          <div style={{ fontSize: 11, color: "#666", marginTop: 4 }}>
            Source: ROOFS.pdf (KE)
          </div>
        </h2>

        {/* Roof type selector */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ fontSize: 13, color: "#ccc", display: "block", marginBottom: 6 }}>
            Roof Type
          </label>
          <select
            value={model.roof_system.roof_type}
            onChange={e => handleParam("roof_system.roof_type", e.target.value)}
            style={{
              width: "100%", padding: "6px 8px", background: "#252540",
              border: "1px solid #444", color: "#fff", borderRadius: 4, fontSize: 13
            }}
          >
            {roofTypeOptions.map(o => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>

        {/* Geometry params */}
        <ParamControl
          label="Span"
          value={model.geometry.span_mm}
          min={1200} max={11000} step={100} unit="mm"
          onChange={v => handleParam("geometry.span_mm", v)}
        />
        <ParamControl
          label="Pitch"
          value={model.geometry.pitch_deg}
          min={10} max={70} step={1} unit="°"
          onChange={v => handleParam("geometry.pitch_deg", v)}
        />
        <ParamControl
          label="Eaves projection"
          value={model.geometry.eaves_projection_mm}
          min={0} max={600} step={25} unit="mm"
          onChange={v => handleParam("geometry.eaves_projection_mm", v)}
        />
        <ParamControl
          label="Building length"
          value={model.geometry.building_length_mm}
          min={3000} max={20000} step={500} unit="mm"
          onChange={v => handleParam("geometry.building_length_mm", v)}
        />
        <ParamControl
          label="Rafter spacing"
          value={model.geometry.rafter_spacing_mm}
          min={400} max={800} step={50} unit="mm"
          onChange={v => handleParam("geometry.rafter_spacing_mm", v)}
        />

        {/* Covering type */}
        <div style={{ marginBottom: 16, marginTop: 8 }}>
          <label style={{ fontSize: 13, color: "#ccc", display: "block", marginBottom: 6 }}>
            Covering Type
          </label>
          <select
            value={model.roof_system.covering_type}
            onChange={e => handleParam("roof_system.covering_type", e.target.value)}
            style={{
              width: "100%", padding: "6px 8px", background: "#252540",
              border: "1px solid #444", color: "#fff", borderRadius: 4, fontSize: 13
            }}
          >
            {Object.keys(COVERING_MIN_PITCH).map(k => (
              <option key={k} value={k}>{k} (min {COVERING_MIN_PITCH[k]}°)</option>
            ))}
            <option value="plain_tiles">plain_tiles (min 35°)</option>
          </select>
        </div>

        {/* Layer filter */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ fontSize: 13, color: "#ccc", display: "block", marginBottom: 6 }}>
            Layer filter
          </label>
          <select
            value={selectedLayer || ""}
            onChange={e => setSelectedLayer(e.target.value || null)}
            style={{
              width: "100%", padding: "6px 8px", background: "#252540",
              border: "1px solid #444", color: "#fff", borderRadius: 4, fontSize: 13
            }}
          >
            <option value="">All layers</option>
            {Object.keys(LAYER_COLORS).map(l => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
        </div>

        {/* Toggles */}
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "#ccc", marginBottom: 12 }}>
          <input type="checkbox" checked={showBattens}
                 onChange={e => setShowBattens(e.target.checked)} />
          Show battens
        </label>

        {/* Geometry panel */}
        <GeometryPanel geometry={model.geometry} />

        {/* Validation */}
        <ValidationPanel validation={model.validation || validateModel(model)} />
      </div>

      {/* Right: Konva canvas */}
      <div style={{ flex: 1 }}>
        <div style={{
          fontSize: 14, color: "#4FC3F7", marginBottom: 8, fontWeight: "bold"
        }}>
          Cross Section — {model.roof_system.roof_type.replace(/_/g, " ").toUpperCase()}
        </div>
        <Stage
          width={CANVAS_W}
          height={CANVAS_H}
          style={{ background: "#0d0d1a", border: "1px solid #333", borderRadius: 4 }}
        >
          <Layer>
            {visibleShapes.map(shape => (
              <KonvaShape key={shape.id} shape={shape} />
            ))}
          </Layer>
        </Stage>
        <div style={{ marginTop: 8, fontSize: 11, color: "#555" }}>
          Scale approx 1:{Math.round(1 / scale)} | All dimensions in mm |
          Source: ROOFS.pdf (KE Engineering Reference) |
          ⚠ Geometry only — no structural analysis
        </div>
      </div>
    </div>
  );
}
