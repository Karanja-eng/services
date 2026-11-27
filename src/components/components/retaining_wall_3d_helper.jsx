import React from "react";
import RcCadBimModal from "./RcCadBimModal";

export default function RetainingWall3DVisualization({
  inputs = {},
  results = {},
  theme = "light",
  wallType = "cantilever",
}) {
  const labels = {
    cantilever: "Cantilever Retaining Wall",
    gravity: "Gravity Retaining Wall",
    anchored: "Anchored Retaining Wall",
    "sheet-pile": "Sheet Pile Wall",
    "bored-pile": "Bored Pile Wall",
    diaphragm: "Diaphragm Wall",
  };
  const label = labels[wallType] || wallType;

  const params = {
    stem_height_mm: Number(inputs.stem_height || inputs.height || 3500),
    base_width_mm: Number(inputs.base_width || 2400),
    stem_thickness_mm: Number(inputs.stem_thickness || 300),
    cover_mm: Number(inputs.cover || 40),
  };

  return (
    <RcCadBimModal
      buttonLabel="Show 2D/3D CAD & BIM"
      title={`${label} — CAD & BIM`}
      subtitle="Retaining Wall Design"
      generator="retaining_wall"
      params={params}
      theme={theme}
      legacyElementType="retaining_MRW1"
      legacyElementData={{ inputs, results }}
    />
  );
}
