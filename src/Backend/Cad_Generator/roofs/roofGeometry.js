/**
 * roofGeometry.js — Shared roof geometry engine for React/Konva/Three.js
 * Consumes the same canonical model JSON as the Python engine.
 * Source: ROOFS.pdf (KE Engineering Reference)
 *
 * Coordinate system (matches Python engine):
 *   X: horizontal span direction (0 = left wall plate)
 *   Y: vertical height (0 = wall plate top)
 *   Z: building length direction (0 = near gable)  [3D only]
 *
 * All units: millimetres internally.
 */

// ---------------------------------------------------------------------------
// Constants from document
// ---------------------------------------------------------------------------
export const DOCUMENT_SOURCE = "ROOFS.pdf (KE Engineering Reference)";

export const SPAN_LIMITS = {
  lean_to:       2400,
  couple:        3600,
  closed_couple: 4800,
  collar_beam:   5500,
  purlin_double: 7200,
  trussed_rafter: 11000,
  timber_truss:  8000,
  steel_truss:   30000,
};

export const COVERING_MIN_PITCH = {
  handmade_clay_tiles:  45,
  machine_pressed_tiles: 35,
  plain_tiles:          35,
  roll_single_lap:      30,
  trough_single_lap:    15,
  slates:               25,
  GI_sheet_class1:      10,
  GI_sheet_class3:       4,
  built_up_felt:         1,
};

// ---------------------------------------------------------------------------
// Core geometry functions (deterministic, pure)
// ---------------------------------------------------------------------------

/** Convert degrees to radians */
export const toRad = (deg) => (deg * Math.PI) / 180;

/** Rise for a symmetric pitched roof */
export const roofRise = (spanMm, pitchDeg) =>
  (spanMm / 2) * Math.tan(toRad(pitchDeg));

/** Slant length of rafter (half span, no eaves) */
export const rafterLength = (spanMm, pitchDeg) =>
  (spanMm / 2) / Math.cos(toRad(pitchDeg));

/** Total rafter length including eaves projection */
export const rafterLengthTotal = (spanMm, pitchDeg, eavesMm) =>
  rafterLength(spanMm, pitchDeg) + eavesMm / Math.cos(toRad(pitchDeg));

/** Batten gauge — plain tiles (ROOFS.pdf p.52) */
export const gaugeForPlainTile = (tileLengthMm = 265, lapMm = 65) =>
  (tileLengthMm - lapMm) / 2;

/** Batten gauge — single lap tile (ROOFS.pdf p.53) */
export const gaugeForSingleLapTile = (tileLengthMm, headLapMm = 75) =>
  tileLengthMm - headLapMm;

/** Batten gauge — centre nailed slate (ROOFS.pdf p.55) */
export const gaugeCentreNailedSlate = (slateLengthMm, lapMm) =>
  (slateLengthMm - lapMm) / 2;

/** Batten gauge — head nailed slate (ROOFS.pdf p.55) */
export const gaugeHeadNailedSlate = (slateLengthMm, lapMm) =>
  (slateLengthMm - (lapMm + 25)) / 2;

/** Point at distance along a sloped rafter from origin (2D) */
export const pointAlongRafter = (x0, y0, pitchDeg, dist) => ({
  x: x0 + dist * Math.cos(toRad(pitchDeg)),
  y: y0 + dist * Math.sin(toRad(pitchDeg)),
});

// ---------------------------------------------------------------------------
// Roof geometry model — all key points in 2D cross-section
// ---------------------------------------------------------------------------

/**
 * Compute all key 2D cross-section points from canonical model parameters.
 * Returns an object with named geometry primitives.
 */
export function computeCrossSectionGeometry(model) {
  const { span_mm, pitch_deg, eaves_projection_mm, building_length_mm,
          tile_length_mm = 265, tile_lap_mm = 65 } = model.geometry;

  const halfSpan = span_mm / 2;
  const rise = roofRise(span_mm, pitch_deg);
  const slant = rafterLength(span_mm, pitch_deg);
  const slantTotal = rafterLengthTotal(span_mm, pitch_deg, eaves_projection_mm);
  const battenGauge = gaugeForPlainTile(tile_length_mm, tile_lap_mm);

  // Key 2D cross-section points (X=horizontal, Y=vertical)
  const points = {
    leftWallPlate:  { x: 0,              y: 0     },
    rightWallPlate: { x: span_mm,        y: 0     },
    ridge:          { x: halfSpan,       y: rise  },
    leftEaves:      { x: -eaves_projection_mm,         y: 0 },
    rightEaves:     { x: span_mm + eaves_projection_mm, y: 0 },
  };

  // Collar beam position (collar_beam roof: h/3 from bottom)
  const collarY = rise / 3;
  const collarXLeft = collarY / Math.tan(toRad(pitch_deg));
  points.collarLeft  = { x: collarXLeft,          y: collarY };
  points.collarRight = { x: span_mm - collarXLeft, y: collarY };

  // Purlin position (mid-span of rafter = 50% up the rafter)
  const purlinDist = slant * 0.5;
  points.purlinLeft  = pointAlongRafter(0, 0, pitch_deg, purlinDist);
  points.purlinRight = {
    x: span_mm - points.purlinLeft.x,
    y: points.purlinLeft.y
  };

  // Strut base (directly below purlin on ceiling line y=0)
  points.strutBaseLeft  = { x: points.purlinLeft.x,  y: 0 };
  points.strutBaseRight = { x: points.purlinRight.x, y: 0 };

  // Batten positions along left rafter
  const battens = [];
  let d = 0;
  while (d < slantTotal) {
    battens.push(pointAlongRafter(-eaves_projection_mm, 0, pitch_deg, d));
    d += battenGauge;
  }

  return {
    halfSpan, rise, slant, slantTotal, battenGauge,
    points, battens,
    pitch_deg, span_mm, eaves_projection_mm, building_length_mm,
  };
}

// ---------------------------------------------------------------------------
// Validation (mirrors Python logic)
// ---------------------------------------------------------------------------

export function validateModel(model) {
  const issues = [];
  const { span_mm, pitch_deg } = model.geometry;
  const { roof_type, covering_type } = model.roof_system;

  const maxSpan = SPAN_LIMITS[roof_type];
  if (maxSpan && span_mm > maxSpan) {
    issues.push({
      checkId: "SPAN_MAX",
      result: "fail",
      message: `${roof_type} span ${span_mm}mm exceeds max ${maxSpan}mm (source: ROOFS.pdf)`,
    });
  }

  if (pitch_deg < 10 || pitch_deg > 70) {
    issues.push({
      checkId: "PITCH_RANGE",
      result: "fail",
      message: `Pitch ${pitch_deg}° outside 10–70° range for pitched roofs`,
    });
  }

  const minPitch = COVERING_MIN_PITCH[covering_type];
  if (minPitch && pitch_deg < minPitch) {
    issues.push({
      checkId: "COVERING_PITCH",
      result: "fail",
      message: `Covering '${covering_type}' requires ≥${minPitch}°; model has ${pitch_deg}°`,
    });
  }

  if (issues.length === 0) {
    issues.push({ checkId: "ALL_CHECKS", result: "pass", message: "All checks passed" });
  }

  return {
    status: issues.some(i => i.result === "fail") ? "errors" : "valid",
    checks: issues,
  };
}

// ---------------------------------------------------------------------------
// Konva 2D shape generators
// ---------------------------------------------------------------------------

/**
 * Generate Konva Line configs for a complete cross-section.
 * Each shape has { id, type, konvaProps, layer, componentType }
 * Scale: screenPixelsPerMm — set externally (e.g. 0.1 = 1:10 scale on screen)
 */
export function generateKonvaShapes(model, options = {}) {
  const {
    scale = 0.1,          // mm → screen pixels
    originX = 80,         // screen origin X
    originY = 400,        // screen origin Y (wall plate level)
    showBattens = true,
    showDimensions = true,
  } = options;

  const geo = computeCrossSectionGeometry(model);
  const { points, battens, pitch_deg, span_mm, eaves_projection_mm } = geo;
  const shapes = [];
  let id = 0;

  const mm2px = (mm) => mm * scale;
  const pt = (p) => ({ x: originX + mm2px(p.x), y: originY - mm2px(p.y) });

  // Helper to push a Konva line
  const addLine = (x1, y1, x2, y2, layer, componentType, stroke = "#ffffff", strokeWidth = 2) => {
    shapes.push({
      id: `shape_${id++}`,
      type: "Line",
      layer,
      componentType,
      konvaProps: {
        points: [
          originX + mm2px(x1), originY - mm2px(y1),
          originX + mm2px(x2), originY - mm2px(y2),
        ],
        stroke,
        strokeWidth,
        lineCap: "round",
      },
    });
  };

  const addRect = (x, y, w, h, layer, componentType, fill = "transparent", stroke = "#ffffff", strokeWidth = 2) => {
    shapes.push({
      id: `shape_${id++}`,
      type: "Rect",
      layer,
      componentType,
      konvaProps: {
        x: originX + mm2px(x),
        y: originY - mm2px(y) - mm2px(h),
        width: mm2px(w),
        height: mm2px(h),
        fill,
        stroke,
        strokeWidth,
      },
    });
  };

  const addText = (x, y, text, layer, fontSize = 10, fill = "#cccccc") => {
    shapes.push({
      id: `shape_${id++}`,
      type: "Text",
      layer,
      componentType: "annotation",
      konvaProps: {
        x: originX + mm2px(x),
        y: originY - mm2px(y),
        text,
        fontSize,
        fill,
        fontFamily: "monospace",
      },
    });
  };

  // -- Walls (simplified)
  const wallH = 600; const wallT = 300;
  addRect(-wallT, -wallH, wallT, wallH, "WALL_PLATE", "wall", "#555", "#888", 1);
  addRect(span_mm, -wallH, wallT, wallH, "WALL_PLATE", "wall", "#555", "#888", 1);

  // -- Wall plates
  const wpW = 100; const wpD = 50;
  addRect(-wpW, -wpD, wpW, wpD, "WALL_PLATE", "wall_plate", "#8B6914", "#c8a000", 2);
  addRect(span_mm, -wpD, wpW, wpD, "WALL_PLATE", "wall_plate", "#8B6914", "#c8a000", 2);
  addText(-wpW - 50, -wpD / 2, "100×50 WP", "ANNOTATIONS", 9, "#c8a000");

  // -- Left rafter
  addLine(points.leftEaves.x, 0,
          points.ridge.x, points.ridge.y,
          "RAFTER", "common_rafter", "#ffffff", 3);

  // -- Right rafter
  addLine(points.rightEaves.x, 0,
          points.ridge.x, points.ridge.y,
          "RAFTER", "common_rafter", "#ffffff", 3);

  // -- Ridge board
  const ridgeT = 32; const ridgeD = 150;
  addRect(points.ridge.x - ridgeT / 2, points.ridge.y - ridgeD,
          ridgeT, ridgeD, "RIDGE", "ridge_board", "#8B6914", "#ffd700", 2);
  addText(points.ridge.x + 30, points.ridge.y, "32mm RIDGE", "ANNOTATIONS", 9, "#ffd700");

  // -- Ceiling joist (if closed couple or above)
  const roofType = model.roof_system.roof_type;
  if (["closed_couple", "collar_beam", "purlin_double", "trussed_rafter"].includes(roofType)) {
    addLine(0, 0, span_mm, 0, "CEILING_JOIST", "ceiling_joist", "#00bfff", 2);
    addText(span_mm / 2 - 100, -60, "CEILING JOIST", "ANNOTATIONS", 9, "#00bfff");
  }

  // -- Collar beam
  if (roofType === "collar_beam") {
    addLine(points.collarLeft.x, points.collarLeft.y,
            points.collarRight.x, points.collarRight.y,
            "COLLAR", "collar", "#00ff88", 2);
    addText(span_mm / 2 - 80, points.collarLeft.y + 40,
            "150×50 COLLAR", "ANNOTATIONS", 9, "#00ff88");
  }

  // -- Purlin and strut (purlin_double)
  if (roofType === "purlin_double") {
    // Left purlin
    addRect(points.purlinLeft.x - 30, points.purlinLeft.y,
            63, 150, "PURLIN", "purlin", "#00aa44", "#00ff00", 2);
    addText(points.purlinLeft.x - 150, points.purlinLeft.y + 80,
            "150×63 PURLIN", "ANNOTATIONS", 9, "#00ff00");
    // Right purlin
    addRect(points.purlinRight.x - 30, points.purlinRight.y,
            63, 150, "PURLIN", "purlin", "#00aa44", "#00ff00", 2);
    // Struts
    addLine(points.purlinLeft.x, points.purlinLeft.y,
            points.strutBaseLeft.x, points.strutBaseLeft.y,
            "STRUT", "strut", "#ff00ff", 2);
    addLine(points.purlinRight.x, points.purlinRight.y,
            points.strutBaseRight.x, points.strutBaseRight.y,
            "STRUT", "strut", "#ff00ff", 2);
    addText(points.strutBaseLeft.x + 20, points.purlinLeft.y / 2,
            "100×50 STRUT", "ANNOTATIONS", 9, "#ff00ff");
  }

  // -- Battens
  if (showBattens && battens.length > 0) {
    for (let i = 0; i < battens.length; i += 1) {
      const b = battens[i];
      const perpX = -Math.sin(toRad(pitch_deg)) * 15;
      const perpY =  Math.cos(toRad(pitch_deg)) * 15;
      addLine(b.x - perpX, b.y - perpY,
              b.x + perpX, b.y + perpY,
              "BATTEN", "batten", "#006600", 1);
    }
    addText(50, geo.slant * 0.3 * Math.sin(toRad(pitch_deg)) + 50,
            `BATTENS @ ${geo.battenGauge.toFixed(0)}mm GAUGE`, "ANNOTATIONS", 9, "#006600");
  }

  // -- Eaves (fascia box)
  addRect(points.leftEaves.x - 25, -150, 25, 150,
          "EAVES", "fascia", "#443300", "#888800", 1);
  addRect(points.rightEaves.x, -150, 25, 150,
          "EAVES", "fascia", "#443300", "#888800", 1);
  addText(points.leftEaves.x - 120, -75, "FASCIA", "ANNOTATIONS", 9, "#888800");

  // -- Dimensions
  if (showDimensions) {
    // Span
    const dimY = -350;
    addLine(-eaves_projection_mm, dimY, span_mm + eaves_projection_mm, dimY,
            "DIMENSIONS", "dimension", "#aaaaaa", 1);
    addLine(0, dimY - 50, 0, 50, "DIMENSIONS", "dimension", "#aaaaaa", 1);
    addLine(span_mm, dimY - 50, span_mm, 50, "DIMENSIONS", "dimension", "#aaaaaa", 1);
    addText(span_mm / 2 - 150, dimY - 60,
            `SPAN = ${span_mm} mm`, "ANNOTATIONS", 10, "#aaaaaa");

    // Rise
    addLine(span_mm + 400, 0, span_mm + 400, points.ridge.y,
            "DIMENSIONS", "dimension", "#aaaaaa", 1);
    addText(span_mm + 420, points.ridge.y / 2,
            `RISE = ${geo.rise.toFixed(0)} mm`, "ANNOTATIONS", 10, "#aaaaaa");

    // Pitch
    addText(span_mm / 2 - 50, points.ridge.y + 120,
            `PITCH ${pitch_deg}°`, "ANNOTATIONS", 12, "#ffff00");
  }

  return shapes;
}

// ---------------------------------------------------------------------------
// Three.js 3D geometry data (returns raw vertex/geometry data)
// ---------------------------------------------------------------------------

/**
 * Generate 3D geometry descriptors for Three.js / React Three Fiber.
 * Returns an array of mesh descriptors:
 * { id, meshType, geometry, material, position, rotation }
 *
 * Geometry is expressed as parametric data; the React component
 * turns these into actual Three.js BufferGeometry.
 */
export function generateThreeJsDescriptors(model) {
  const geo = computeCrossSectionGeometry(model);
  const { span_mm, pitch_deg, eaves_projection_mm, building_length_mm } = geo;
  const rise = geo.rise;
  const meshes = [];

  // Coordinate mapping: X = span, Y = height, Z = length
  // Three.js uses Y-up by default; we match that here.
  const halfSpan = span_mm / 2;
  const halfLen = building_length_mm / 2;
  const toM = (mm) => mm / 1000; // Convert mm to metres for Three.js world units

  // -- Left roof plane (inclined quad)
  meshes.push({
    id: "roof_plane_left",
    meshType: "PlaneGeometry",
    componentType: "roof_surface",
    geometry: {
      width: toM(geo.slantTotal),
      height: toM(building_length_mm),
    },
    material: { type: "MeshStandardMaterial", color: 0x8B6914, opacity: 0.85, transparent: true },
    position: { x: toM(-halfSpan / 2), y: toM(rise / 2), z: 0 },
    rotation: { x: 0, y: 0, z: toRad(pitch_deg) },
    sourceRef: "KR-006",
  });

  // -- Right roof plane
  meshes.push({
    id: "roof_plane_right",
    meshType: "PlaneGeometry",
    componentType: "roof_surface",
    geometry: {
      width: toM(geo.slantTotal),
      height: toM(building_length_mm),
    },
    material: { type: "MeshStandardMaterial", color: 0x8B6914, opacity: 0.85, transparent: true },
    position: { x: toM(halfSpan / 2), y: toM(rise / 2), z: 0 },
    rotation: { x: 0, y: 0, z: -toRad(pitch_deg) },
    sourceRef: "KR-006",
  });

  // -- Ridge board
  meshes.push({
    id: "ridge_board",
    meshType: "BoxGeometry",
    componentType: "ridge_board",
    geometry: {
      width: toM(32),
      height: toM(150),
      depth: toM(building_length_mm),
    },
    material: { type: "MeshStandardMaterial", color: 0xC8A000 },
    position: { x: 0, y: toM(rise), z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    sourceRef: "KR-003",
  });

  // -- Wall plates
  ["left", "right"].forEach((side) => {
    const xPos = side === "left" ? toM(-halfSpan - 50) : toM(halfSpan + 50);
    meshes.push({
      id: `wall_plate_${side}`,
      meshType: "BoxGeometry",
      componentType: "wall_plate",
      geometry: {
        width: toM(100),
        height: toM(50),
        depth: toM(building_length_mm),
      },
      material: { type: "MeshStandardMaterial", color: 0xA0522D },
      position: { x: xPos, y: toM(-25), z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      sourceRef: "KR-006",
    });
  });

  // -- Common rafters (representative set)
  const rafterSpacing = model.geometry.rafter_spacing_mm || 400;
  const nRafters = Math.floor(building_length_mm / rafterSpacing);
  for (let i = 0; i <= nRafters; i++) {
    const zPos = toM(-halfLen + i * rafterSpacing);
    // Left rafter
    meshes.push({
      id: `rafter_L_${i}`,
      meshType: "BoxGeometry",
      componentType: "common_rafter",
      geometry: {
        width: toM(50),
        height: toM(geo.slantTotal),
        depth: toM(50),
      },
      material: { type: "MeshStandardMaterial", color: 0xDEB887 },
      position: { x: toM(-halfSpan / 2), y: toM(rise / 2), z: zPos },
      rotation: { x: 0, y: 0, z: toRad(pitch_deg) },
      sourceRef: "KR-006",
    });
    // Right rafter
    meshes.push({
      id: `rafter_R_${i}`,
      meshType: "BoxGeometry",
      componentType: "common_rafter",
      geometry: {
        width: toM(50),
        height: toM(geo.slantTotal),
        depth: toM(50),
      },
      material: { type: "MeshStandardMaterial", color: 0xDEB887 },
      position: { x: toM(halfSpan / 2), y: toM(rise / 2), z: zPos },
      rotation: { x: 0, y: 0, z: -toRad(pitch_deg) },
      sourceRef: "KR-006",
    });
  }

  // -- Ceiling joists
  const roofType = model.roof_system.roof_type;
  if (["closed_couple", "collar_beam", "purlin_double"].includes(roofType)) {
    for (let i = 0; i <= nRafters; i++) {
      const zPos = toM(-halfLen + i * rafterSpacing);
      meshes.push({
        id: `ceiling_joist_${i}`,
        meshType: "BoxGeometry",
        componentType: "ceiling_joist",
        geometry: { width: toM(span_mm), height: toM(50), depth: toM(50) },
        material: { type: "MeshStandardMaterial", color: 0x4169E1 },
        position: { x: 0, y: toM(-25), z: zPos },
        rotation: { x: 0, y: 0, z: 0 },
        sourceRef: "KR-006",
      });
    }
  }

  return meshes;
}

// ---------------------------------------------------------------------------
// Parameter editor helpers
// ---------------------------------------------------------------------------

/**
 * Returns updated model JSON when a parameter changes.
 * Recomputes derived geometry; preserves all other fields.
 */
export function updateModelParameter(model, paramPath, newValue) {
  const updated = JSON.parse(JSON.stringify(model)); // deep clone
  const keys = paramPath.split(".");
  let target = updated;
  for (let i = 0; i < keys.length - 1; i++) {
    target = target[keys[i]];
  }
  target[keys[keys.length - 1]] = newValue;

  // Recompute derived geometry
  const { span_mm, pitch_deg, eaves_projection_mm,
          tile_length_mm = 265, tile_lap_mm = 65 } = updated.geometry;
  updated.geometry.rise_mm = parseFloat(roofRise(span_mm, pitch_deg).toFixed(1));
  updated.geometry.rafter_length_mm = parseFloat(rafterLength(span_mm, pitch_deg).toFixed(1));
  updated.geometry.rafter_total_with_eaves_mm = parseFloat(
    rafterLengthTotal(span_mm, pitch_deg, eaves_projection_mm).toFixed(1)
  );
  updated.geometry.batten_gauge_mm = parseFloat(
    gaugeForPlainTile(tile_length_mm, tile_lap_mm).toFixed(1)
  );

  // Re-validate
  updated.validation = validateModel(updated);
  return updated;
}

// ---------------------------------------------------------------------------
// Model factory (mirrors Python RoofParameters defaults)
// ---------------------------------------------------------------------------

export function createDefaultModel(overrides = {}) {
  const base = {
    schema_version: "1.0.0",
    name: "New Roof",
    units: { internal: "mm", display: "mm", angle_unit: "degrees" },
    roof_system: {
      roof_type: "closed_couple",
      structural_material: "timber_softwood",
      span_category: "short",
      covering_type: "plain_tiles",
    },
    geometry: {
      span_mm: 4800,
      pitch_deg: 35,
      eaves_projection_mm: 375,
      building_length_mm: 9000,
      tile_length_mm: 265,
      tile_lap_mm: 65,
      rafter_spacing_mm: 400,
    },
  };

  // Apply overrides
  const model = { ...base };
  if (overrides.roof_system) Object.assign(model.roof_system, overrides.roof_system);
  if (overrides.geometry)    Object.assign(model.geometry, overrides.geometry);
  if (overrides.name)        model.name = overrides.name;

  // Compute derived fields
  const { span_mm, pitch_deg, eaves_projection_mm,
          tile_length_mm, tile_lap_mm } = model.geometry;
  model.geometry.rise_mm = parseFloat(roofRise(span_mm, pitch_deg).toFixed(1));
  model.geometry.rafter_length_mm = parseFloat(rafterLength(span_mm, pitch_deg).toFixed(1));
  model.geometry.rafter_total_with_eaves_mm = parseFloat(
    rafterLengthTotal(span_mm, pitch_deg, eaves_projection_mm).toFixed(1)
  );
  model.geometry.batten_gauge_mm = parseFloat(
    gaugeForPlainTile(tile_length_mm, tile_lap_mm).toFixed(1)
  );

  model.validation = validateModel(model);
  return model;
}
