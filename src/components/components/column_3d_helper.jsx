import React from "react";
import RcCadBimModal from "./RcCadBimModal";

export default function Column3DVisualization({
  inputs = {},
  results = {},
  theme = "light",
  columnType = "rectangular",
}) {
  const labels = {
    rectangular: "Rectangular Column",
    circular: "Circular Column",
    "l-shaped": "L-shaped Column",
    "t-shaped": "T-shaped Column",
    "i-shaped": "I-shaped Column",
    "circular-helix": "Circular Column with Helix",
  };
  const label = labels[columnType] || columnType;

  const params = {
    width_mm: Number(inputs.b || 300),
    depth_mm: Number(inputs.h || 300),
    height_mm: Number(inputs.lo || 3500),
    cover_mm: Number(results?.dimensions?.cover || inputs.cover || 40),
  };

  return (
    <RcCadBimModal
      buttonLabel="Show 2D/3D CAD & BIM"
      title={`${label} — CAD & BIM`}
      subtitle="Column Design"
      generator="column"
      params={params}
      theme={theme}
      legacyElementType="column_MC1"
      legacyElementData={{
        columnWidth: (inputs.b || 300) / 1000,
        columnDepth: (inputs.h || 300) / 1000,
        barCount: results?.bar_selection?.num_bars || 4,
        barDiameter: (results?.bar_selection?.bar_dia || 16) / 1000,
        linkDiameter: (results?.bar_selection?.links_dia || 8) / 1000,
        linkSpacing: (results?.bar_selection?.links_spacing || 200) / 1000,
        cover: (results?.dimensions?.cover || inputs.cover || 40) / 1000,
        firstLiftHeight: (inputs.lo || 3500) / 1000,
      }}
    />
  );
}
