import React from "react";
import RcCadBimModal from "./RcCadBimModal";

/**
 * Beam 2D/3D CAD & BIM Visualization Component
 */
export default function Beam3DVisualization({
  inputs = {},
  results = {},
  theme = "light",
  beamType = "simply_supported",
}) {
  const labels = {
    simply_supported: "Simply Supported Beam",
    cantilever: "Cantilever Beam",
    continuous: "Continuous Beam",
    fixed: "Fixed Beam",
    propped: "Propped Cantilever",
  };
  const label = labels[beamType] || beamType;

  const params = {
    span_mm: Number(inputs.span || inputs.L || 6000) * (Number(inputs.span || inputs.L || 6000) < 100 ? 1000 : 1),
    width_mm: Number(inputs.b || inputs.width || 300),
    depth_mm: Number(inputs.h || inputs.depth || 600),
    cover_mm: Number(inputs.cover || 30),
  };

  return (
    <RcCadBimModal
      buttonLabel="Show 2D/3D CAD & BIM"
      title={`${label} — CAD & BIM`}
      subtitle="Beam Design"
      generator="beam"
      params={params}
      theme={theme}
      legacyElementType="beam_MB1"
      legacyElementData={{ inputs, results }}
    />
  );
}
