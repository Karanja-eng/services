import React from "react";
import RcCadBimModal from "./RcCadBimModal";

export default function Wall3DVisualization({
  inputs = {},
  results = {},
  theme = "light",
  wallType = "rectangular",
}) {
  const labels = {
    rectangular: "Rectangular Wall",
    sloped: "Sloped Wall",
    "stepped-wall": "Stepped Wall",
    "buttressed-wall": "Buttressed Wall",
    "tee-wall": "Tee Wall",
  };
  const label = labels[wallType] || wallType;

  const params = {
    length_mm: Number(inputs.length || 4000),
    height_mm: Number(inputs.height || 3000),
    thickness_mm: Number(inputs.thickness || 200),
    cover_mm: Number(inputs.cover || 30),
  };

  return (
    <RcCadBimModal
      buttonLabel="Show 2D/3D CAD & BIM"
      title={`${label} — CAD & BIM`}
      subtitle="Wall Design"
      generator="wall"
      params={params}
      theme={theme}
      legacyElementType="wall_MW1"
      legacyElementData={{ inputs, results }}
    />
  );
}
