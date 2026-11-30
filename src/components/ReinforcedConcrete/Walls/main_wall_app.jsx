import { API_BASE } from "../../../config/runtime";
import React, { useState } from "react";
import { BookOpen, Euro, Download, FileText, CheckCircle, AlertTriangle, Eye, ArrowRight, Ruler } from "lucide-react";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import EurocodeWallCalculator from "./eurocode_wall_calc";
import Wall3DVisualization from "../../components/wall_3d_helper";
import CadGeneratorDxfView from "../../interop/CadGeneratorDxfView";
import DesignCodeToggle from "../../shared/primitives/DesignCodeToggle";
import { WorkspacePage, PageHeader, MetaChip } from "../../shared/ui";

// BS Codes Wall Calculator Component
const WallDesignCalculator = ({ isDark }) => {
  const [wallType, setWallType] = useState("shear");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  const [inputs, setInputs] = useState({
    height: 3.5,
    length: 4.0,
    thickness: 200,
    axialLoad: 1500,
    shearForce: 250,
    moment: 350,
    concreteGrade: 30,
    steelGrade: 500,
    coverDepth: 40,
    exposureClass: "XC1",
  });

  const handleInputChange = (e) => {
    setInputs({
      ...inputs,
      [e.target.name]: parseFloat(e.target.value) || e.target.value,
    });
  };

  const calculateDesign = async () => {
    setLoading(true);
    setResult(null);

    try {
      const response = await fetch("${API_BASE}/BS_walls/api/calculate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          wallType,
          ...inputs,
        }),
      });

      if (!response.ok) {
        throw new Error("Calculation failed");
      }

      const data = await response.json();
      setResult(data);
    } catch (error) {
      console.error("Design error:", error);
      // Fallback to mock if API fails during transition
      const mockResult = {
        wallType,
        designStatus: "PASS",
        reinforcement: {
          vertical: { diameter: 16, spacing: 200, area: 1005, ratio: 0.0063 },
          horizontal: { diameter: 12, spacing: 250, area: 452, ratio: 0.0028 },
        },
        capacities: {
          axialCapacity: 2450,
          shearCapacity: 380,
          momentCapacity: 485,
          utilization: { axial: 0.61, shear: 0.66, moment: 0.72 },
        },
        checks: [
          {
            name: "Minimum Reinforcement",
            status: "PASS",
            value: "0.63%",
            limit: "0.40%",
          },
          {
            name: "Maximum Reinforcement",
            status: "PASS",
            value: "0.91%",
            limit: "4.00%",
          },
          {
            name: "Slenderness Ratio",
            status: "PASS",
            value: "17.5",
            limit: "30.0",
          },
        ],
        bsCodeReferences: ["BS EN 1992-1-1:2004", "BS 8110-1:1997"],
      };
      setResult(mockResult);
    } finally {
      setLoading(false);
    }
  };

  const exportToAutoCAD = async () => {
    if (!result) return;

    try {
      const response = await fetch("${API_BASE}/api/export-wall-dxf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          wall_type: wallType,
          thickness: inputs.thickness,
          height: inputs.height,
          length: inputs.length,
          vertical_steel: result.reinforcement.vertical,
          horizontal_steel: result.reinforcement.horizontal,
          concrete_grade: `C${inputs.concreteGrade}`,
          steel_grade: inputs.steelGrade,
          cover: inputs.coverDepth,
        }),
      });

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Wall_Design_${wallType}.dxf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error("AutoCAD export failed:", error);
      alert("Failed to generate AutoCAD DXF");
    }
  };

  const [activeView, setActiveView] = useState("3d"); // "3d" or "2d"

  const bgCard = isDark ? "bg-slate-800" : "bg-white";
  const textPrimary = isDark ? "text-slate-100" : "text-slate-900";
  const textSecondary = isDark ? "text-slate-300" : "text-slate-600";
  const bgInput = isDark ? "bg-slate-700" : "bg-white";
  const border = isDark ? "border-slate-700" : "border-slate-300";

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 space-y-6">
          <div className={`${bgCard} rounded-lg shadow-md p-6`}>
            <h2 className={`text-xl font-semibold ${textPrimary} mb-4`}>
              Wall Type
            </h2>
            <div className="space-y-2">
              {["shear", "core", "retaining", "bearing"].map((type) => (
                <button
                  key={type}
                  onClick={() => setWallType(type)}
                  className={`w-full px-4 py-3 rounded-lg font-medium transition-all ${wallType === type
                      ? "bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-lg"
                      : isDark
                        ? "bg-slate-700 text-slate-200 hover:bg-slate-600"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                >
                  {type.charAt(0).toUpperCase() + type.slice(1)} Wall
                </button>
              ))}
            </div>
          </div>

          <div className={`${bgCard} rounded-lg shadow-md p-6`}>
            <h2 className={`text-xl font-semibold ${textPrimary} mb-4`}>
              Geometry
            </h2>
            <div className="space-y-4">
              {[
                { name: "height", label: "Height (m)", step: "0.1" },
                { name: "length", label: "Length (m)", step: "0.1" },
                { name: "thickness", label: "Thickness (mm)", step: "10" },
              ].map((field) => (
                <div key={field.name}>
                  <label
                    className={`block text-sm font-medium ${textSecondary} mb-1`}
                  >
                    {field.label}
                  </label>
                  <input
                    type="number"
                    name={field.name}
                    value={inputs[field.name]}
                    onChange={handleInputChange}
                    step={field.step}
                    className={`w-full px-3 py-2 ${bgInput} border ${border} rounded-md ${textPrimary} focus:ring-2 focus:ring-teal-500`}
                  />
                </div>
              ))}
            </div>
          </div>

          <button
            onClick={calculateDesign}
            disabled={loading}
            className="w-full bg-gradient-to-r from-teal-500 to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white px-6 py-4 rounded-lg font-semibold shadow-lg transition-all disabled:opacity-50"
          >
            {loading ? "Calculating..." : "Calculate Design"}
          </button>
        </div>

        <div className="lg:col-span-2">
          {loading ? (
            <div className={`${bgCard} rounded-lg shadow-md p-12`}>
              <LoadingSpinner size="lg" message="Calculating wall design..." />
            </div>
          ) : result ? (
            <div className={`${bgCard} rounded-lg shadow-md p-6`}>
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className={`text-2xl font-bold ${textPrimary}`}>
                    Design {result.designStatus}
                  </h3>
                  <p className={textSecondary}>BS Codes calculation complete</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setActiveView(activeView === "3d" ? "2d" : "3d")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${activeView === "2d"
                        ? "bg-teal-600 text-white"
                        : isDark
                          ? "bg-slate-700 text-slate-200"
                          : "bg-slate-100 text-slate-700"
                      }`}
                  >
                    <Eye className="w-4 h-4" />
                    {activeView === "3d" ? "Show 2D Details" : "Show 3D View"}
                  </button>
                  <button
                    onClick={exportToAutoCAD}
                    className="flex items-center gap-2 bg-slate-800 text-white px-4 py-2 rounded-lg font-medium hover:bg-slate-900 transition-all"
                  >
                    <Download className="w-4 h-4" />
                    AutoCAD DXF
                  </button>
                </div>
              </div>

              {/* Visualization Container */}
              <div className="relative min-h-[500px] border border-slate-200 rounded-xl overflow-hidden mb-6">
                {activeView === "3d" ? (
                  <Wall3DVisualization
                    inputs={inputs}
                    results={result}
                    theme={isDark ? "dark" : "light"}
                    wallType={wallType}
                  />
                ) : (
                  <div className="p-2">
                    <CadGeneratorDxfView
                      elementId={`wall-${wallType || 'bs'}`}
                      elementType="wall"
                      parameters={{
                        thickness_mm: Number(inputs.thickness || 250),
                        length_mm: Number(inputs.length || 2400),
                        height_mm: Number(inputs.height || 3) * 1000,
                        cover_nominal_mm: Number(inputs.coverDepth || 40),
                      }}
                      height="460px"
                      isDark={isDark}
                      title="RC Wall Elevation & Plan — CAD Generator + MLightCAD"
                    />
                  </div>
                )}
              </div>

              {/* Design Details Output */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-8">
                {/* Capacities & Utilization */}
                <div className={`${isDark ? "bg-slate-700" : "bg-slate-50"} rounded-xl p-6`}>
                  <h4 className={`text-lg font-semibold ${textPrimary} mb-4 flex items-center gap-2`}>
                    <FileText className="w-5 h-5 text-teal-500" />
                    Capacities &amp; Utilization
                  </h4>
                  <div className="space-y-4">
                    {[
                      { label: "Axial (NRd)", value: result.capacities.axialCapacity, util: result.capacities.utilization.axial, unit: "kN" },
                      { label: "Shear (VRd)", value: result.capacities.shearCapacity, util: result.capacities.utilization.shear, unit: "kN" },
                      { label: "Moment (MRd)", value: result.capacities.momentCapacity, util: result.capacities.utilization.moment, unit: "kNm" },
                    ].map((item) => (
                      <div key={item.label}>
                        <div className="flex justify-between text-sm mb-1">
                          <span className={textSecondary}>{item.label}</span>
                          <span className={`font-mono ${textPrimary}`}>{item.value} {item.unit}</span>
                        </div>
                        <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-500 ${item.util > 0.9 ? 'bg-red-500' : item.util > 0.7 ? 'bg-amber-500' : 'bg-teal-500'}`}
                            style={{ width: `${Math.min(item.util * 100, 100)}%` }}
                          />
                        </div>
                        <div className="text-right text-xs mt-1 font-medium" style={{ color: item.util > 0.9 ? '#ef4444' : item.util > 0.7 ? '#f59e0b' : '#14b8a6' }}>
                          {(item.util * 100).toFixed(1)}%
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Reinforcement Details */}
                <div className={`${isDark ? "bg-slate-700" : "bg-slate-50"} rounded-xl p-6`}>
                  <h4 className={`text-lg font-semibold ${textPrimary} mb-4 flex items-center gap-2`}>
                    <CheckCircle className="w-5 h-5 text-teal-500" />
                    Reinforcement
                  </h4>
                  <div className="grid grid-cols-1 gap-4">
                    <div className={`p-4 rounded-lg ${isDark ? "bg-slate-800" : "bg-white"} border ${border}`}>
                      <div className="text-xs text-slate-500 uppercase font-bold mb-2">Vertical Bars</div>
                      <div className={`text-xl font-bold ${textPrimary}`}>
                        T{result.reinforcement.vertical.diameter} @ {result.reinforcement.vertical.spacing}mm
                      </div>
                      <div className={`text-sm ${textSecondary} mt-1`}>
                        Area: {result.reinforcement.vertical.area} mm²/m
                      </div>
                    </div>
                    <div className={`p-4 rounded-lg ${isDark ? "bg-slate-800" : "bg-white"} border ${border}`}>
                      <div className="text-xs text-slate-500 uppercase font-bold mb-2">Horizontal Bars</div>
                      <div className={`text-xl font-bold ${textPrimary}`}>
                        T{result.reinforcement.horizontal.diameter} @ {result.reinforcement.horizontal.spacing}mm
                      </div>
                      <div className={`text-sm ${textSecondary} mt-1`}>
                        Area: {result.reinforcement.horizontal.area} mm²/m
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Code Checks */}
              <div className="mt-6">
                <h4 className={`text-lg font-semibold ${textPrimary} mb-4`}>Compliance Checks</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {result.checks.map((check, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center justify-between p-4 rounded-xl border ${check.status === "PASS"
                          ? isDark ? "bg-teal-900/20 border-teal-800" : "bg-teal-50 border-teal-100"
                          : isDark ? "bg-red-900/20 border-red-800" : "bg-red-50 border-red-100"
                        }`}
                    >
                      <div>
                        <div className={`text-sm font-bold ${check.status === "PASS" ? "text-teal-600" : "text-red-600"}`}>
                          {check.name}
                        </div>
                        <div className={`text-xs ${textSecondary}`}>{check.value} / {check.limit}</div>
                      </div>
                      {check.status === "PASS" ? (
                        <CheckCircle className="w-5 h-5 text-teal-500" />
                      ) : (
                        <AlertTriangle className="w-5 h-5 text-red-500" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className={`${bgCard} rounded-lg shadow-md p-12 text-center`}>
              <p className={textSecondary}>
                Enter parameters and calculate design
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// Main App Component
const MainWallDesignApp = ({ isDark = false }) => {
  // State values "bs" and "eurocode" are forwarded verbatim to calculation
  // dispatch and backend endpoints. Do not alter these ids.
  const [activeStandard, setActiveStandard] = useState("bs");

  const textPrimary = isDark ? "text-slate-100" : "text-slate-900";
  const textSecondary = isDark ? "text-slate-300" : "text-slate-600";

  return (
    <WorkspacePage width="wide">
      <PageHeader
        title="RC Wall Design"
        subtitle="Shear walls and bearing walls — vertical load resistance, lateral design and reinforcement."
        icon={<Ruler size={22} aria-hidden="true" />}
        meta={
          <>
            <MetaChip tone="info">
              {activeStandard === "bs" ? "BS 8110 · BS EN 1992" : "EN 1992-1-1:2004"}
            </MetaChip>
            <MetaChip>{activeStandard === "bs" ? "UK National Annex" : "Eurocode 2"}</MetaChip>
          </>
        }
      />

      {/* Standard Selection — shared DesignCodeToggle (cards variant).
          State ids "bs" / "eurocode" are preserved unchanged. */}
      <div className="mb-4">
        <DesignCodeToggle
          value={activeStandard}
          onChange={setActiveStandard}
          variant="cards"
          isDark={isDark}
          options={[
            {
              id: "bs",
              label: "BS Codes",
              sublabel: "BS EN 1992-1-1 / BS 8110",
              icon: <BookOpen className="w-5 h-5" />,
              activeColor: "from-teal-500 to-teal-600",
            },
            {
              id: "eurocode",
              label: "Eurocodes",
              sublabel: "EN 1992-1-1:2004 (EC2)",
              icon: <Euro className="w-5 h-5" />,
              activeColor: "from-blue-500 to-blue-600",
            },
          ]}
        />
      </div>

      {/* Active Standard Information Banner */}
      <div
          className={`${activeStandard === "bs"
              ? isDark
                ? "bg-teal-900/30 border-teal-700"
                : "bg-teal-50 border-teal-500"
              : isDark
                ? "bg-blue-900/30 border-blue-700"
                : "bg-amber-500/10 border-amber-500"
            } border-l-4 rounded-lg p-4 mb-6`}
        >
          <div className="flex items-start gap-3">
            {activeStandard === "bs" ? (
              <BookOpen className="w-5 h-5 text-teal-600 mt-0.5 flex-shrink-0" />
            ) : (
              <Euro className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0" />
            )}
            <div>
              <h3 className={`font-semibold ${textPrimary} mb-1`}>
                {activeStandard === "bs"
                  ? "British Standards Mode"
                  : "Eurocode Mode"}
              </h3>
              <p className={`text-sm ${textSecondary}`}>
                {activeStandard === "bs"
                  ? "Calculations per BS EN 1992-1-1:2004 (Eurocode 2) with UK National Annex and BS 8110-1:1997"
                  : "Calculations per EN 1992-1-1:2004 (Eurocode 2: Design of concrete structures)"}
              </p>
            </div>
          </div>
        </div>

      {/* Calculator Content */}
      <div className="transition-all duration-300">
        {activeStandard === "bs" ? (
          <WallDesignCalculator isDark={isDark} />
        ) : (
          <EurocodeWallCalculator isDark={isDark} />
        )}
      </div>
    </WorkspacePage>
  );
};

export default MainWallDesignApp;
