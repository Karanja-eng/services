import React from "react";
import RcCadBimModal from "./RcCadBimModal";

export default function Slab3DVisualization({
  inputs = {},
  results = {},
  theme = "light",
  slabType = "flat",
}) {
  const labels = {
    flat: "Flat Slab",
    "two-way": "Two-Way Slab",
    waffle: "Waffle Slab",
    "ribbed-slab": "Ribbed Slab",
    "solid-slab": "Solid Slab",
    "one-way": "One-Way Slab",
  };
  const label = labels[slabType] || slabType;

  const params = {
    lx_mm: Number(inputs.lx || 4000),
    ly_mm: Number(inputs.ly || 5000),
    thickness_mm: Number(inputs.h || inputs.thickness || 200),
    cover_mm: Number(inputs.cover || 25),
  };

  return (
    <RcCadBimModal
      buttonLabel="Show 2D/3D CAD & BIM"
      title={`${label} — CAD & BIM`}
      subtitle="Slab Design"
      generator="slab"
      params={params}
      theme={theme}
      legacyElementType="slab_MS1"
      legacyElementData={{ inputs, results }}
    />
  );
}
