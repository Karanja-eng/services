import React from "react";
import RcCadBimModal from "./RcCadBimModal";

export default function Foundation3DVisualization({
  inputs = {},
  results = {},
  theme = "light",
  foundationType = "pad",
}) {
  const labels = {
    pad: "Pad Foundation",
    "square-pad": "Square Pad Foundation",
    "rectangular-pad": "Rectangular Pad Foundation",
    "strap-footing": "Strap Footing",
    "pile-cap": "Pile Cap Foundation",
    "combined-footing": "Combined Footing",
  };
  const label = labels[foundationType] || foundationType;

  const params = {
    lx_mm: Number(inputs.lx || inputs.length || 2000),
    ly_mm: Number(inputs.ly || inputs.width || 2000),
    depth_mm: Number(inputs.h || inputs.depth || 450),
    cover_mm: Number(inputs.cover || 50),
  };

  return (
    <RcCadBimModal
      buttonLabel="Show 2D/3D CAD & BIM"
      title={`${label} — CAD & BIM`}
      subtitle="Foundation Design"
      generator="pad_footing"
      params={params}
      theme={theme}
      legacyElementType="foundation_MF1"
      legacyElementData={{ inputs, results }}
    />
  );
}
