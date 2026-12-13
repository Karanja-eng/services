import React, { useState, useEffect, Suspense, lazy } from "react";
import {
  Calculator,
  FileText,
  Settings,
  Download,
  Save,
  Eye,
  Box,
  X,
  CheckCircle,
} from "lucide-react";
import Foundation3DVisualization from "../../components/foundation_3d_helper";
import axios from "axios";
import { control } from "../../shared/ui/tokens";
import { API_BASE } from "../../../config/runtime";

// Lazy-load heavy CAD and 3D visualization only when modal opens
const CadDrawer = lazy(() => import("../../Drawings/cad_drawing"));
const StructuralVisualizationComponent = lazy(() => import("../../Drawings/visualise_component"));

const BSCodesFoundation = ({ isDark = false, siteSoil = null }) => {
  const [foundationType, setFoundationType] = useState("pad");
  const [columnShape, setColumnShape] = useState("square");
  const [columnPosition, setColumnPosition] = useState("centre");
  const [activeTab, setActiveTab] = useState("input");

  useEffect(() => {
    if (siteSoil?.allowableBearingKpa) {
      setInputs((prev) => ({ ...prev, soilBearing: String(siteSoil.allowableBearingKpa) }));
    }
  }, [siteSoil]);

  // Input States
  const [inputs, setInputs] = useState({
    // Loads
    deadLoad: "",
    liveLoad: "",
    windLoad: "",
    momentX: "",
    momentY: "",
    shearX: "",
    shearY: "",

    // Column Dimensions
    columnWidth: "",
    columnDepth: "",
    columnDiameter: "",

    // Material Properties
    concreteFck: "30",
    steelFyk: "500",
    soilBearing: "",

    // Foundation Dimensions (for checking/iteration)
    foundationLength: "",
    foundationWidth: "",
    foundationDepth: "",

    // Pile Foundation
    pileCount: "",
    pileDiameter: "",
    pileCapacity: "",
    pileSpacing: "",

    // Cover and other
    cover: "50",
    density: "24",
    columnSpacing: "",
  });

  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [isDrawingModalOpen, setIsDrawingModalOpen] = useState(false);
  const [isVisualizerModalOpen, setIsVisualizerModalOpen] = useState(false);

  const handleInputChange = (e) => {
    setInputs({ ...inputs, [e.target.name]: e.target.value });
  };

  const calculateFoundation = async () => {
    setLoading(true);
    try {
      // Map frontend inputs to backend snake_case model
      const apiInputs = {
        foundation_type: foundationType,
        column_shape: columnShape,
        column_position: columnPosition,
        dead_load: parseFloat(inputs.deadLoad) || 0,
        live_load: parseFloat(inputs.liveLoad) || 0,
        wind_load: parseFloat(inputs.windLoad) || 0,
        moment_x: parseFloat(inputs.momentX) || 0,
        moment_y: parseFloat(inputs.momentY) || 0,
        shear_x: parseFloat(inputs.shearX) || 0,
        shear_y: parseFloat(inputs.shearY) || 0,
        column_width: parseFloat(inputs.columnWidth) || null,
        column_depth: parseFloat(inputs.columnDepth) || null,
        column_diameter: parseFloat(inputs.columnDiameter) || null,
        concrete_fck: parseFloat(inputs.concreteFck) || 30,
        steel_fyk: parseFloat(inputs.steelFyk) || 500,
        soil_bearing: parseFloat(inputs.soilBearing) || 0,
        cover: parseFloat(inputs.cover) || 50,
        density: parseFloat(inputs.density) || 24,
        foundation_length: parseFloat(inputs.foundationLength) || null,
        foundation_width: parseFloat(inputs.foundationWidth) || null,
        foundation_depth: parseFloat(inputs.foundationDepth) || null,
        pile_count: parseInt(inputs.pileCount) || null,
        pile_diameter: parseFloat(inputs.pileDiameter) || null,
        pile_capacity: parseFloat(inputs.pileCapacity) || null,
        pile_spacing: parseFloat(inputs.pileSpacing) || null,
        column_spacing: parseFloat(inputs.columnSpacing) || null,
      };

      // Map foundation type to endpoint
      const endpointMap = {
        pad: 'pad-foundation',
        strip: 'strip-foundation',
        pile: 'pile-foundation',
        pilecap: 'pile-cap',
        combined: 'combined-footing', // Added support for combined
        raft: 'raft-foundation'    // Added support for raft
      };

      const endpoint = endpointMap[foundationType] || 'pad-foundation';

      const response = await fetch(`${API_BASE}/foundation_bakend/design/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(apiInputs),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.detail || 'Calculation failed');
      }

      const data = await response.json();

      // Map backend response (snake_case) to frontend (camelCase)
      const mappedResults = {
        designSummary: {
          status: data.design_summary.status,
          utilizationRatio: data.design_summary.utilization_ratio,
          foundationSize: data.design_summary.foundation_size,
        },
        loadAnalysis: {
          totalVerticalLoad: data.load_analysis.total_vertical_load,
          designLoad: data.load_analysis.design_load,
          bearingPressure: data.load_analysis.bearing_pressure,
          allowablePressure: data.load_analysis.allowable_pressure,
        },
        reinforcement: {
          mainBarsX: data.reinforcement.main_bars_x,
          mainBarsY: data.reinforcement.main_bars_y,
          area: data.reinforcement.area,
          areaRequired: data.reinforcement.area_required,
        },
        checks: data.checks.map(check => ({
          description: check.description,
          value: check.value,
          limit: check.limit,
          status: check.status,
          ratio: check.ratio,
        })),
        bsReferences: data.bs_references,
      };

      setResults(mappedResults);
      setActiveTab("results");
    } catch (error) {
      console.error('Foundation calculation error:', error);
      alert(`Error: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const downloadFoundationDXF = async () => {
    try {
      const response = await axios.post(`${API_BASE}/api/export-foundation-dxf`, {
        foundation_type: foundationType,
        params: {
          ...inputs,
          // Add any specific mappings if needed by the backend
          length: parseFloat(inputs.foundationLength),
          width: parseFloat(inputs.foundationWidth),
          depth: parseFloat(inputs.foundationDepth),
          column_width: parseFloat(inputs.columnWidth),
          column_depth: parseFloat(inputs.columnDepth),
          column_diameter: parseFloat(inputs.columnDiameter),
        }
      }, {
        responseType: 'blob'
      });

      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `${foundationType}_foundation_${new Date().getTime()}.dxf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      console.error('DXF export error:', error);
      alert("Failed to export DXF. Please try again.");
    }
  };

  const renderInputSection = () => {
    return (
      <div className="space-y-6">
        {/* Foundation Type Selection */}
        <div className="bg-white dark:bg-[#0B132B] p-5 sm:p-6 rounded-xl border border-gray-200 dark:border-[#1E305C] shadow-sm">
          <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
            Foundation Type
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            {["pad", "strip", "pile", "pilecap", "combined", "raft"].map((type) => (
              <button
                key={type}
                onClick={() => setFoundationType(type)}
                className={`min-h-[44px] p-3 rounded-lg border-2 transition-all font-medium text-sm flex items-center justify-center text-center ${foundationType === type
                  ? "border-amber-500 bg-amber-500/10 text-amber-500 dark:text-amber-400 font-semibold shadow-sm"
                  : "border-gray-200 dark:border-[#1E305C] hover:border-amber-400/50 dark:hover:border-amber-500/50 dark:bg-[#0D1730] text-gray-700 dark:text-slate-300"
                  }`}
              >
                {type.charAt(0).toUpperCase() + type.slice(1)}{" "}
                {type === "pilecap" ? "Cap" : type === "raft" ? "" : "Footing"}
              </button>
            ))}
          </div>
        </div>

        {/* Column Configuration */}
        {foundationType === "pad" && (
          <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
            <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
              Column Configuration
            </h3>
            <div className="grid grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">
                  Column Shape
                </label>
                <select
                  value={columnShape}
                  onChange={(e) => setColumnShape(e.target.value)}
                  className={`${control.base} ${control.select}`}
                >
                  <option value="square">Square</option>
                  <option value="rectangular">Rectangular</option>
                  <option value="circular">Circular</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">
                  Column Position
                </label>
                <select
                  value={columnPosition}
                  onChange={(e) => setColumnPosition(e.target.value)}
                  className={`${control.base} ${control.select}`}
                >
                  <option value="centre">Centre</option>
                  <option value="edge">Edge (Eccentric)</option>
                  <option value="corner">Corner</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Combined Footing Configuration */}
        {foundationType === "combined" && (
          <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
            <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
              Combined Footing Details
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <InputField
                label="Column Spacing (c/c)"
                name="columnSpacing"
                value={inputs.columnSpacing}
                onChange={handleInputChange}
                unit="mm"
              />
            </div>
          </div>
        )}

        {/* Loads Input */}
        <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
          <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
            Design Loads (kN, kNm)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <InputField
              label="Dead Load (Gk)"
              name="deadLoad"
              value={inputs.deadLoad}
              onChange={handleInputChange}
              unit="kN"
            />
            <InputField
              label="Live Load (Qk)"
              name="liveLoad"
              value={inputs.liveLoad}
              onChange={handleInputChange}
              unit="kN"
            />
            <InputField
              label="Wind Load (Wk)"
              name="windLoad"
              value={inputs.windLoad}
              onChange={handleInputChange}
              unit="kN"
            />
            <InputField
              label="Moment X"
              name="momentX"
              value={inputs.momentX}
              onChange={handleInputChange}
              unit="kNm"
            />
            <InputField
              label="Moment Y"
              name="momentY"
              value={inputs.momentY}
              onChange={handleInputChange}
              unit="kNm"
            />
            <InputField
              label="Shear X"
              name="shearX"
              value={inputs.shearX}
              onChange={handleInputChange}
              unit="kN"
            />
          </div>
        </div>

        {/* Column Dimensions */}
        <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
          <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
            Column Dimensions (mm)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {columnShape !== "circular" ? (
              <>
                <InputField
                  label="Column Width"
                  name="columnWidth"
                  value={inputs.columnWidth}
                  onChange={handleInputChange}
                  unit="mm"
                />
                <InputField
                  label="Column Depth"
                  name="columnDepth"
                  value={inputs.columnDepth}
                  onChange={handleInputChange}
                  unit="mm"
                />
              </>
            ) : (
              <InputField
                label="Column Diameter"
                name="columnDiameter"
                value={inputs.columnDiameter}
                onChange={handleInputChange}
                unit="mm"
              />
            )}
          </div>
        </div>

        {/* Material Properties */}
        <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
          <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
            Material Properties (BS EN 1992-1-1)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <InputField
              label="Concrete fck"
              name="concreteFck"
              value={inputs.concreteFck}
              onChange={handleInputChange}
              unit="MPa"
            />
            <InputField
              label="Steel fyk"
              name="steelFyk"
              value={inputs.steelFyk}
              onChange={handleInputChange}
              unit="MPa"
            />
            <InputField
              label="Soil Bearing"
              name="soilBearing"
              value={inputs.soilBearing}
              onChange={handleInputChange}
              unit="kN/m²"
            />
            <InputField
              label="Cover"
              name="cover"
              value={inputs.cover}
              onChange={handleInputChange}
              unit="mm"
            />
          </div>
        </div>

        {/* Foundation Dimensions */}
        <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
          <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
            Foundation Dimensions (mm)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <InputField
              label="Length (L)"
              name="foundationLength"
              value={inputs.foundationLength}
              onChange={handleInputChange}
              unit="mm"
            />
            <InputField
              label="Width (B)"
              name="foundationWidth"
              value={inputs.foundationWidth}
              onChange={handleInputChange}
              unit="mm"
            />
            <InputField
              label="Depth (D)"
              name="foundationDepth"
              value={inputs.foundationDepth}
              onChange={handleInputChange}
              unit="mm"
            />
          </div>
        </div>

        {/* Pile Foundation Inputs */}
        {(foundationType === "pile" || foundationType === "pilecap") && (
          <div className="bg-white dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
            <h3 className="text-lg font-semibold text-gray-800 dark:text-slate-100 mb-4">
              Pile Configuration (BS 8004)
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <InputField
                label="Number of Piles"
                name="pileCount"
                value={inputs.pileCount}
                onChange={handleInputChange}
              />
              <InputField
                label="Pile Diameter"
                name="pileDiameter"
                value={inputs.pileDiameter}
                onChange={handleInputChange}
                unit="mm"
              />
              <InputField
                label="Pile Capacity"
                name="pileCapacity"
                value={inputs.pileCapacity}
                onChange={handleInputChange}
                unit="kN"
              />
              <InputField
                label="Pile Spacing"
                name="pileSpacing"
                value={inputs.pileSpacing}
                onChange={handleInputChange}
                unit="mm"
              />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-3">
          <button className="px-6 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center gap-2">
            <Save className="w-5 h-5" />
            Save Project
          </button>
          <button
            onClick={calculateFoundation}
            disabled={loading}
            className="px-6 py-3 bg-amber-500 text-slate-950 font-semibold rounded-lg hover:bg-amber-600 transition-colors flex items-center gap-2 disabled:bg-gray-400"
          >
            <Calculator className="w-5 h-5" />
            {loading ? "Calculating..." : "Design Foundation"}
          </button>
        </div>
      </div>
    );
  };

  const renderResults = () => {
    if (!results) return null;

    return (
      <div className="space-y-6">
        {/* Design Summary */}
        <div
          className={`p-6 rounded-lg border-2 ${results.designSummary.status === "PASS"
            ? "bg-green-50 border-green-500"
            : "bg-red-50 border-red-500"
            }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <CheckCircle
                className={`w-8 h-8 ${results.designSummary.status === "PASS"
                  ? "text-green-600"
                  : "text-red-600"
                  }`}
              />
              <div>
                <h3 className="text-xl font-bold text-gray-800">
                  Design {results.designSummary.status}
                </h3>
                <p className="text-gray-600">
                  Utilization Ratio:{" "}
                  {(results.designSummary.utilizationRatio * 100).toFixed(1)}%
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-sm text-gray-600">Foundation Size</p>
              <p className="text-lg font-semibold text-gray-800">
                {results.designSummary.foundationSize}
              </p>
            </div>
          </div>
        </div>

        {/* Load Analysis Table */}
        <div className="bg-white dark:bg-[#111C38] rounded-lg border border-gray-200 dark:border-[#1E305C] overflow-hidden">
          <div className="bg-gray-50 dark:bg-[#0B132B] px-6 py-3 border-b border-gray-200 dark:border-[#1E305C]">
            <h3 className="text-lg font-semibold text-gray-800">
              Load Analysis (BS EN 1990)
            </h3>
          </div>
          <table className="w-full">
            <thead className="bg-gray-100 dark:bg-[#1E305C]">
              <tr>
                <th className="px-6 py-3 text-left text-sm font-semibold text-gray-700 dark:text-slate-200">
                  Parameter
                </th>
                <th className="px-6 py-3 text-right text-sm font-semibold text-gray-700">
                  Value
                </th>
                <th className="px-6 py-3 text-right text-sm font-semibold text-gray-700">
                  Unit
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              <tr>
                <td className="px-6 py-3 text-gray-700 dark:text-slate-300">
                  Total Vertical Load (SLS)
                </td>
                <td className="px-6 py-3 text-right font-medium">
                  {results.loadAnalysis.totalVerticalLoad}
                </td>
                <td className="px-6 py-3 text-right text-gray-600">kN</td>
              </tr>
              <tr className="bg-gray-50 dark:bg-[#111C38]">
                <td className="px-6 py-3 text-gray-700">
                  Design Load (ULS: 1.35Gk + 1.5Qk)
                </td>
                <td className="px-6 py-3 text-right font-medium">
                  {results.loadAnalysis.designLoad}
                </td>
                <td className="px-6 py-3 text-right text-gray-600">kN</td>
              </tr>
              <tr>
                <td className="px-6 py-3 text-gray-700">
                  Bearing Pressure (SLS)
                </td>
                <td className="px-6 py-3 text-right font-medium">
                  {results.loadAnalysis.bearingPressure}
                </td>
                <td className="px-6 py-3 text-right text-gray-600">kN/m²</td>
              </tr>
              <tr className="bg-gray-50">
                <td className="px-6 py-3 text-gray-700">
                  Allowable Bearing Pressure
                </td>
                <td className="px-6 py-3 text-right font-medium">
                  {results.loadAnalysis.allowablePressure}
                </td>
                <td className="px-6 py-3 text-right text-gray-600">kN/m²</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Design Checks Table */}
        <div className="bg-white dark:bg-[#111C38] rounded-lg border border-gray-200 dark:border-[#1E305C] overflow-hidden">
          <div className="bg-gray-50 dark:bg-[#0B132B] px-6 py-3 border-b border-gray-200 dark:border-[#1E305C]">
            <h3 className="text-lg font-semibold text-gray-800">
              Design Checks (BS EN 1992-1-1)
            </h3>
          </div>
          <table className="w-full">
            <thead className="bg-gray-100 dark:bg-[#1E305C]">
              <tr>
                <th className="px-6 py-3 text-left text-sm font-semibold text-gray-700">
                  Check Description
                </th>
                <th className="px-6 py-3 text-right text-sm font-semibold text-gray-700">
                  Applied
                </th>
                <th className="px-6 py-3 text-right text-sm font-semibold text-gray-700">
                  Capacity
                </th>
                <th className="px-6 py-3 text-center text-sm font-semibold text-gray-700">
                  Ratio
                </th>
                <th className="px-6 py-3 text-center text-sm font-semibold text-gray-700">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {results.checks.map((check, idx) => (
                <tr
                  key={idx}
                  className={idx % 2 === 0 ? "bg-white" : "bg-gray-50"}
                >
                  <td className="px-6 py-3 text-gray-700">
                    {check.description}
                  </td>
                  <td className="px-6 py-3 text-right font-medium">
                    {check.value}
                  </td>
                  <td className="px-6 py-3 text-right font-medium">
                    {check.limit}
                  </td>
                  <td className="px-6 py-3 text-center">
                    <span
                      className={`px-3 py-1 rounded-full text-sm ${check.ratio < 0.9
                        ? "bg-green-100 text-green-800"
                        : check.ratio < 1.0
                          ? "bg-yellow-100 text-yellow-800"
                          : "bg-red-100 text-red-800"
                        }`}
                    >
                      {(check.ratio * 100).toFixed(0)}%
                    </span>
                  </td>
                  <td className="px-6 py-3 text-center">
                    <span
                      className={`px-3 py-1 rounded text-sm font-medium ${check.status === "PASS"
                        ? "bg-green-100 text-green-800"
                        : "bg-red-100 text-red-800"
                        }`}
                    >
                      {check.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Reinforcement Details */}
        <div className="bg-white dark:bg-[#111C38] rounded-lg border border-gray-200 dark:border-[#1E305C] overflow-hidden">
          <div className="bg-gray-50 dark:bg-[#0B132B] px-6 py-3 border-b border-gray-200 dark:border-[#1E305C]">
            <h3 className="text-lg font-semibold text-gray-800">
              Reinforcement Details (BS 8666)
            </h3>
          </div>
          <div className="p-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <p className="text-sm text-gray-600 mb-1">
                  Main Bars (X-Direction)
                </p>
                <p className="text-lg font-semibold text-gray-800">
                  {results.reinforcement.mainBarsX}
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">
                  Main Bars (Y-Direction)
                </p>
                <p className="text-lg font-semibold text-gray-800">
                  {results.reinforcement.mainBarsY}
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Area Provided</p>
                <p className="text-lg font-semibold text-gray-800">
                  {results.reinforcement.area} mm²/m
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-600 mb-1">Area Required</p>
                <p className="text-lg font-semibold text-gray-800">
                  {results.reinforcement.areaRequired} mm²/m
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* BS References */}
        <div className="bg-gray-50 dark:bg-[#111C38] p-6 rounded-lg border border-gray-200 dark:border-[#1E305C]">
          <h4 className="font-semibold text-gray-800 mb-3">
            Design Standards Referenced
          </h4>
          <ul className="space-y-2">
            {results.bsReferences.map((ref, idx) => (
              <li
                key={idx}
                className="text-sm text-gray-700 flex items-start gap-2"
              >
                <span className="text-amber-500 mt-1">•</span>
                <span>{ref}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* 3D Visualization Component */}
        <Foundation3DVisualization
          inputs={inputs}
          results={results}
          theme={isDark ? "dark" : "light"}
          foundationType={foundationType}
        />

        <div className="flex flex-wrap justify-end gap-3 mt-8">
          <button
            onClick={() => setIsVisualizerModalOpen(true)}
            className="px-6 py-3 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors flex items-center gap-2"
          >
            <Box size={20} />
            View 3D
          </button>
          <button
            onClick={() => setIsDrawingModalOpen(true)}
            className="px-6 py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors flex items-center gap-2"
          >
            <Eye size={20} />
            View 2D
          </button>
          <button
            onClick={downloadFoundationDXF}
            className="px-6 py-3 bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors flex items-center gap-2"
          >
            <Download size={20} />
            Export CAD (DXF)
          </button>
          <button className="px-6 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center gap-2">
            <Download className="w-5 h-5" />
            Export PDF Report
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#070D1E] text-gray-900 dark:text-slate-100 transition-colors">
      {/* Header */}
      <header className="bg-white dark:bg-[#0B132B] border-b border-gray-200 dark:border-[#1E305C] shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-5">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                Foundation Design System
              </h1>
              <p className="text-gray-500 dark:text-slate-400 text-sm mt-0.5">
                Professional BS Standard Compliant Tool (BS 8110 / BS 8004)
              </p>
            </div>
            <Settings className="w-6 h-6 text-gray-400 hover:text-amber-500 dark:hover:text-amber-400 cursor-pointer transition-colors" />
          </div>
        </div>
      </header>

      {/* Navigation Tabs */}
      <div className="bg-white dark:bg-[#0B132B] border-b border-gray-200 dark:border-[#1E305C] shadow-sm">
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex gap-1 overflow-x-auto">
            <TabButton
              active={activeTab === "input"}
              onClick={() => setActiveTab("input")}
              icon={<Calculator className="w-5 h-5" />}
            >
              Design Input
            </TabButton>
            <TabButton
              active={activeTab === "results"}
              onClick={() => setActiveTab("results")}
              icon={<FileText className="w-5 h-5" />}
              disabled={!results}
            >
              Results & Checks
            </TabButton>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 py-8">
        {activeTab === "input" && renderInputSection()}
        {activeTab === "results" && renderResults()}
      </main>

      {/* 2D Drawing Modal */}
      {isDrawingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#0B132B] w-full h-full rounded-xl overflow-hidden flex flex-col shadow-2xl border border-gray-700">
            <div className="p-4 bg-[#0B132B] text-[#F8FAFC] border-b border-[#1E305C] flex justify-between items-center">
              <div className="flex items-center gap-3">
                <FileText className="text-blue-400" />
                <h3 className="text-lg font-bold">Foundation Detailing (2D CAD)</h3>
              </div>
              <button
                onClick={() => setIsDrawingModalOpen(false)}
                className="p-2 hover:bg-gray-700 rounded-full transition-colors"
                title="Close"
              >
                <X size={24} />
              </button>
            </div>
            <div className="flex-1 relative bg-slate-950">
              <Suspense fallback={<div className="flex h-full items-center justify-center text-slate-400">Loading CAD Workspace...</div>}>
                <CadDrawer
                  isDark={true}
                  initialObjects={[{
                    id: 'foundation-1',
                    type: 'member',
                    memberType: 'foundation',
                    foundationType: foundationType,
                    config: { ...inputs, ...results?.reinforcement },
                    x: 200,
                    y: 200,
                    scale: 0.2,
                    layerId: 'structural'
                  }]}
                />
              </Suspense>
            </div>
          </div>
        </div>
      )}

      {/* 3D Visualizer Modal */}
      {isVisualizerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#0B132B] w-full h-full rounded-xl overflow-hidden flex flex-col shadow-2xl border border-gray-700">
            <div className="p-4 bg-[#0B132B] text-[#F8FAFC] border-b border-[#1E305C] flex justify-between items-center">
              <div className="flex items-center gap-3">
                <Box className="text-purple-400" />
                <h3 className="text-lg font-bold">Foundation Structural Analysis (3D)</h3>
              </div>
              <button
                onClick={() => setIsVisualizerModalOpen(false)}
                className="p-2 hover:bg-gray-700 rounded-full transition-colors"
                title="Close"
              >
                <X size={24} />
              </button>
            </div>
            <div className="flex-1 relative bg-slate-900">
              <Suspense fallback={<div className="flex h-full items-center justify-center text-slate-400">Loading 3D Visualizer...</div>}>
                <StructuralVisualizationComponent
                  visible={true}
                  componentType={foundationType === 'pile' || foundationType === 'pilecap' ? 'foundation_MF2' : 'foundation_MF1'}
                  componentData={{ ...inputs, ...results?.reinforcement }}
                />
              </Suspense>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const InputField = ({
  label,
  name,
  value,
  onChange,
  unit,
  type = "number",
}) => (
  <div>
    <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1">
      {label}
    </label>
    <div className="relative">
      <input
        type={type}
        name={name}
        value={value}
        onChange={onChange}
        step="0.01"
        className={`${control.base} pr-12`}
      />
      {unit && (
        <span className="absolute right-3 top-2 text-sm text-gray-500 dark:text-slate-400">
          {unit}
        </span>
      )}
    </div>
  </div>
);

const TabButton = ({ active, onClick, children, icon, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={`min-h-[44px] px-4 sm:px-6 py-3 font-medium transition-all flex items-center gap-2 ${
      active
        ? "text-amber-500 border-b-2 border-amber-500 bg-amber-500/10 dark:text-amber-400"
        : "text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-50 dark:hover:bg-[#162344]"
    } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
  >
    {icon}
    {children}
  </button>
);

export default BSCodesFoundation;
