import { API_BASE } from "../../../config/runtime";
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Calculator, FileText, Settings, Download, Save } from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Scatter,
  ComposedChart,
  ResponsiveContainer,
} from "recharts";
import Column3DVisualization from "../../components/column_3d_helper";
import CadGeneratorDxfView from "../../interop/CadGeneratorDxfView";
import { control } from "../../shared/ui/tokens";

const ColumnApp = () => {
  const navigate = useNavigate();
  // geometry / loads
  const [mode, setMode] = useState("uniaxial");
  const [b, setB] = useState(300);
  const [h, setH] = useState(300);
  const [N, setN] = useState(1480); // kN
  const [M, setM] = useState(54); // kNm (uniaxial)
  const [Mx, setMx] = useState(40); // kNm (biaxial)
  const [My, setMy] = useState(20); // kNm (biaxial)
  const [alpha, setAlpha] = useState(1.0);

  // cover / tie / aggregate
  const [cover, setCover] = useState(40);
  const [tieDia, setTieDia] = useState(8);
  const [maxAgg, setMaxAgg] = useState(20);

  // structural / slenderness
  const [braced, setBraced] = useState(true);
  const [endTop, setEndTop] = useState(1);
  const [endBottom, setEndBottom] = useState(1);
  const [lo, setLo] = useState(3500); // mm
  const [inclination, setInclination] = useState(0); // degrees
  const [fireRes, setFireRes] = useState(1.5); // hours

  // bar diameter input (user selectable)
  const barDiameterOptions = [6, 8, 10, 12, 16, 20, 25, 32, 40];
  const [barDiameter, setBarDiameter] = useState(16);

  // UI state
  const [result, setResult] = useState(null);
  const [chartVisible, setChartVisible] = useState(false);
  const [chartData, setChartData] = useState([]);

  // backend API base for column interaction endpoints (mounted in FastAPI as /column_interaction)
  const API = `${API_BASE}/column_interaction`;

  // Submit design request
  const handleSubmit = async (e) => {
    e.preventDefault();
    let payload = {
      mode,
      b,
      h,
      N,
      cover,
      tie_dia: tieDia,
      max_agg: maxAgg,
      bar_diameter: barDiameter,
      braced,
      end_top: endTop,
      end_bottom: endBottom,
      lo,
      inclination,
      fire_res: fireRes,
    };

    if (mode === "uniaxial") {
      payload.M = M;
    } else if (mode === "biaxial") {
      payload.Mx = Mx;
      payload.My = My;
      payload.alpha = alpha;
    }

    try {
      const res = await fetch(`${API}/design-column`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      console.log("API ->", data);
      setResult(data);

      // Chart data is now included in the response
      if (data.chart_data) {
        setChartData(data.chart_data);
      } else {
        setChartData([]);
      }

      setChartVisible(true); // Auto-switch to results view
    } catch (err) {
      console.error("API Error:", err);
      setResult({ status: "error", message: "Failed to connect to design API" });
    }
  };

  const randColor = () =>
    `#${Math.floor(Math.random() * 0xffffff)
      .toString(16)
      .padStart(6, "0")}`;

  // Helper to safely extract bar selection regardless of server key names
  const getBarSelection = (resp) => {
    if (!resp) return null;
    return (
      resp.bar_selection ??
      resp.barSelection ??
      resp.bars ??
      resp.bars_selection ??
      null
    );
  };

  // Chart renderer (x-axis projection)
  const renderChart = (axis = "x") => {
    if (!chartVisible || !chartData.length) return null;
    const scatterPoints = [];
    if (result?.status === "success") {
      if (result.mode === "uniaxial") {
        const dp = result.design_point;
        const cp = result.chart_point;
        if (dp?.N != null && dp?.M != null)
          scatterPoints.push({ name: "Design Load", M: dp.M, N: dp.N });
        if (cp?.N != null && cp?.M != null)
          scatterPoints.push({ name: "Provided Capacity", M: cp.M, N: cp.N });
      } else {
        const dp = result.design_point;
        const cp = result.chart_point;
        if (axis === "x") {
          if (dp?.N != null && dp?.Mx != null)
            scatterPoints.push({ name: "TargetX", M: dp.Mx, N: dp.N });
          if (cp?.N != null && cp?.Mux != null)
            scatterPoints.push({ name: "ChartX", M: cp.Mux, N: cp.N });
        } else {
          if (dp?.N != null && dp?.My != null)
            scatterPoints.push({ name: "TargetY", M: dp.My, N: dp.N });
          if (cp?.N != null && cp?.Muy != null)
            scatterPoints.push({ name: "ChartY", M: cp.Muy, N: cp.N });
        }
      }
    }

    const PALETTE = ["#2563eb", "#0284c7", "#059669", "#7c3aed", "#db2777", "#ea580c", "#0d9488", "#4f46e5"];
    return (
      <div className="w-full h-[320px] sm:h-[380px] min-w-0">
        <ResponsiveContainer width="100%" height="100%" minHeight={280}>
          <ComposedChart
            margin={{ top: 16, right: 16, left: 10, bottom: 28 }}
          >
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="M"
              type="number"
              domain={["auto", "auto"]}
              tick={{ fontSize: 11 }}
              label={{ value: "M/bh² (N/mm²)", position: "insideBottom", offset: -12, fontSize: 11 }}
            />
            <YAxis
              dataKey="N"
              type="number"
              tick={{ fontSize: 11 }}
              label={{ value: "N/bh (N/mm²)", angle: -90, position: "insideLeft", fontSize: 11 }}
              domain={["auto", "auto"]}
            />
            <Tooltip />
            <Legend verticalAlign="bottom" align="center" layout="horizontal" wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
            {chartData.map((dataset, idx) => (
              <Line
                key={idx}
                data={dataset.points}
                dataKey="N"
                name={`${dataset.steelPercentage}%`}
                stroke={PALETTE[idx % PALETTE.length]}
                strokeWidth={1.75}
                dot={false}
              />
            ))}
            {scatterPoints.length > 0 && (
              <Scatter
                name="Analysis Points"
                data={scatterPoints}
                fill="#e11d48"
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    );
  };

  // UI helpers to read server bar data reliably
  const barSel = getBarSelection(result);
  const serverNumBars = barSel
    ? barSel.num_bars ??
    barSel.numBars ??
    barSel.num_bars ??
    barSel.num_bars ??
    null
    : null;
  const serverDia = barSel
    ? barSel.bar_dia ?? barSel.barDia ?? barSel.diameter ?? barSel.diam ?? null
    : null;
  const serverTotalArea = barSel
    ? barSel.total_area ??
    barSel.totalArea ??
    barSel.total_area ??
    barSel.provided_area ??
    null
    : null;
  const serverDistribution = barSel
    ? barSel.distribution ?? barSel.dist ?? null
    : null;

  return (
    <div className="min-h-full bg-gray-100">
      {/* Header */}
      <header className="bg-gray-800 text-white shadow-lg">
        <div className="mx-auto max-w-7xl px-3 py-3 sm:px-4 sm:py-6">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg font-bold leading-tight sm:text-2xl lg:text-3xl">Column Design System</h1>
              <p className="mt-0.5 text-xs text-gray-300 sm:mt-1 sm:text-sm">
                Professional BS EN 1992-1-1 compliant tool
              </p>
            </div>

          </div>
        </div>
      </header>

      {/* Navigation Tabs */}
      <div className="border-b border-gray-200 bg-white shadow-sm">
        <div className="mx-auto max-w-7xl px-2 sm:px-4">
          <div className="flex gap-1 overflow-x-auto">
            <TabButton
              active={!chartVisible}
              onClick={() => setChartVisible(false)}
              icon={<Calculator className="w-5 h-5" />}
            >
              Design Input
            </TabButton>
            <TabButton
              active={chartVisible}
              onClick={() => setChartVisible(true)}
              icon={<FileText className="w-5 h-5" />}
              disabled={!result}
            >
              Results & Charts
            </TabButton>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-2 py-4 sm:px-4 sm:py-8">
        <div>
          {/* Input View */}
          {!chartVisible && (
            <form
              onSubmit={handleSubmit}
              className="bg-white p-6 rounded-lg shadow-sm space-y-6 max-w-4xl mx-auto"
            >
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-xl font-bold text-gray-800">Column Design Input</h2>
              </div>

              {/* Analysis Mode */}
              <div className="bg-white p-6 rounded-lg border border-gray-200">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">
                  Analysis Mode
                </h3>
                <div>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    className={`${control.base} ${control.select}`}
                  >
                    <option value="axial">Axial</option>
                    <option value="uniaxial">Uniaxial</option>
                    <option value="biaxial">Biaxial</option>
                  </select>
                </div>
              </div>

              {/* Structural Parameters */}
              <div className="bg-white p-6 rounded-lg border border-gray-200">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">
                  Structural Parameters
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-gray-700">Stability</label>
                    <select
                      value={braced ? "braced" : "unbraced"}
                      onChange={(e) => setBraced(e.target.value === "braced")}
                      className={`${control.base} ${control.select}`}
                    >
                      <option value="braced">Braced</option>
                      <option value="unbraced">Unbraced</option>
                    </select>
                  </div>
                  <InputField
                    label="Clear Height (lo)"
                    value={lo}
                    onChange={(e) => setLo(+e.target.value)}
                    unit="mm"
                  />
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-gray-700">End Condition Top</label>
                    <select
                      value={endTop}
                      onChange={(e) => setEndTop(+e.target.value)}
                      className={`${control.base} ${control.select}`}
                    >
                      <option value={1}>Condition 1 (Fixed)</option>
                      <option value={2}>Condition 2 (Partial)</option>
                      <option value={3}>Condition 3 (Simple)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-gray-700">End Condition Bottom</label>
                    <select
                      value={endBottom}
                      onChange={(e) => setEndBottom(+e.target.value)}
                      className={`${control.base} ${control.select}`}
                    >
                      <option value={1}>Condition 1 (Fixed)</option>
                      <option value={2}>Condition 2 (Partial)</option>
                      <option value={3}>Condition 3 (Simple)</option>
                    </select>
                  </div>
                  <InputField
                    label="Inclination"
                    value={inclination}
                    onChange={(e) => setInclination(+e.target.value)}
                    unit="deg"
                  />
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-gray-700">Fire Resistance</label>
                    <select
                      value={fireRes}
                      onChange={(e) => setFireRes(+e.target.value)}
                      className={`${control.base} ${control.select}`}
                    >
                      <option value={0.5}>0.5 Hours</option>
                      <option value={1}>1 Hour</option>
                      <option value={1.5}>1.5 Hours</option>
                      <option value={2}>2 Hours</option>
                      <option value={3}>3 Hours</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Column Dimensions */}
              <div className="bg-white p-6 rounded-lg border border-gray-200">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">
                  Column Dimensions
                </h3>
                <div className="grid grid-cols-2 gap-4">
                  <InputField
                    label="Width b"
                    name="width"
                    value={b}
                    onChange={(e) => setB(+e.target.value)}
                    unit="mm"
                  />
                  <InputField
                    label="Depth h"
                    name="depth"
                    value={h}
                    onChange={(e) => setH(+e.target.value)}
                    unit="mm"
                  />
                </div>
              </div>

              {/* Design Loads */}
              <div className="bg-white p-6 rounded-lg border border-gray-200">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">
                  Design Loads
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <InputField
                    label="Axial Load (N)"
                    name="axialLoad"
                    value={N}
                    onChange={(e) => setN(+e.target.value)}
                    unit="kN"
                  />

                  {mode === "axial" ? null : mode === "uniaxial" ? (
                    <InputField
                      label="Moment (M)"
                      name="moment"
                      value={M}
                      onChange={(e) => setM(+e.target.value)}
                      unit="kNm"
                    />
                  ) : (
                    <>
                      <InputField
                        label="Moment X (Mx)"
                        name="momentX"
                        value={Mx}
                        onChange={(e) => setMx(+e.target.value)}
                        unit="kNm"
                      />
                      <InputField
                        label="Moment Y (My)"
                        name="momentY"
                        value={My}
                        onChange={(e) => setMy(+e.target.value)}
                        unit="kNm"
                      />
                      <InputField
                        label="α (Power)"
                        name="alpha"
                        value={alpha}
                        onChange={(e) => setAlpha(+e.target.value)}
                        step="0.1"
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Construction Details */}
              <div className="bg-white p-6 rounded-lg border border-gray-200">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">
                  Construction Details
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  <InputField
                    label="Cover"
                    name="cover"
                    value={cover}
                    onChange={(e) => setCover(+e.target.value)}
                    unit="mm"
                  />
                  <InputField
                    label="Tie Ø"
                    name="tieDia"
                    value={tieDia}
                    onChange={(e) => setTieDia(+e.target.value)}
                    unit="mm"
                  />
                  <InputField
                    label="Max Aggregate"
                    name="maxAgg"
                    value={maxAgg}
                    onChange={(e) => setMaxAgg(+e.target.value)}
                    unit="mm"
                  />
                </div>
              </div>

              {/* Reinforcement Details */}
              <div className="bg-white p-6 rounded-lg border border-gray-200">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">
                  Reinforcement Details
                </h3>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Bar Diameter
                  </label>
                  <select
                    value={barDiameter}
                    onChange={(e) => setBarDiameter(+e.target.value)}
                    className={`${control.base} ${control.select}`}
                  >
                    {barDiameterOptions.map((d) => (
                      <option key={d} value={d}>
                        {d} mm
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Form Actions */}
              <div className="flex justify-end gap-3 sticky bottom-4 bg-white p-4 border-t shadow-lg z-10 rounded-lg">
                <button
                  type="button"
                  className="px-6 py-3 bg-gray-600 text-white rounded-lg hover:bg-gray-700 transition-colors flex items-center gap-2"
                >
                  <Save className="w-5 h-5" />
                  Save Design
                </button>
                <button
                  type="submit"
                  className="px-6 py-3 bg-amber-500 text-slate-950 font-semibold rounded-lg hover:bg-amber-600 transition-colors flex items-center gap-2"
                >
                  <Calculator className="w-5 h-5" />
                  Design Column
                </button>
              </div>
            </form>
          )}

          {/* Results View */}
          {chartVisible && (
            <div className="bg-white p-6 rounded-lg shadow-sm w-full mx-auto space-y-8">
              <h2 className="text-2xl font-bold text-gray-800 border-b pb-4">Analysis & Design Results</h2>

              <div className="flex flex-col xl:flex-row gap-8">
                {/* Result Details & 3D */}
                <div className="flex-1 space-y-6">
                  {result ? (
                    <>
                      <div
                        className={`p-4 rounded-lg mb-4 ${result.status === "success"
                          ? "bg-green-50 text-green-800"
                          : "bg-red-50 text-red-800"
                          }`}
                      >
                        <p className="font-medium">Status: {result.status}</p>
                      </div>
                      {result.status === "success" ? (
                        <div className="space-y-4">
                          <div className="bg-amber-500/10 p-4 rounded-lg border border-blue-100">
                            <p className="text-xs font-bold text-amber-500 uppercase tracking-wider mb-1">Classification</p>
                            <p className="text-lg font-bold text-blue-900">
                              {result.is_inclined ? `Inclined (${result.classification})` : result.classification}
                            </p>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {result.slenderness && (
                              <div className="bg-gray-50 p-4 rounded-lg">
                                <p className="text-xs font-bold text-gray-500 uppercase mb-2">Slenderness Check</p>
                                <div className="text-sm space-y-1">
                                  <div>le,x: <span className="font-medium">{result.slenderness.le_x} mm</span></div>
                                  <div>le,y: <span className="font-medium">{result.slenderness.le_y} mm</span></div>
                                  <div>λx: <span className="font-medium">{result.slenderness.slend_x}</span></div>
                                  <div>λy: <span className="font-medium">{result.slenderness.slend_y}</span></div>
                                </div>
                                {result.slenderness.is_slender && (
                                  <div className="mt-2 pt-2 border-t border-gray-200">
                                    <p className="text-red-600 font-medium">Slender Column.</p>
                                    <div className="text-sm">
                                      <p>Madd,x: {result.slenderness.Madd_x} kNm</p>
                                      <p>Madd,y: {result.slenderness.Madd_y} kNm</p>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="space-y-4">
                              <div className="bg-gray-50 p-4 rounded-lg">
                                <p className="text-sm text-gray-600">Design Loads</p>
                                {result.mode === "axial" ? (
                                  <p className="text-lg font-medium text-gray-800">
                                    N = {result.loads.N.toFixed(1)} kN
                                  </p>
                                ) : result.mode === "uniaxial" ? (
                                  <p className="text-lg font-medium text-gray-800">
                                    N = {result.loads.N.toFixed(1)} kN
                                    <br />M = {result.loads.Mx.toFixed(2)} kNm
                                  </p>
                                ) : (
                                  <p className="text-lg font-medium text-gray-800">
                                    N = {result.loads.N.toFixed(1)} kN
                                    <br />
                                    Mx = {result.loads.Mx.toFixed(2)} kNm, My = {result.loads.My.toFixed(2)} kNm
                                  </p>
                                )}
                              </div>

                              <div className="bg-gray-50 p-4 rounded-lg">
                                <p className="text-sm text-gray-600">Steel Requirement</p>
                                <div className="text-lg font-medium text-gray-800">
                                  <p>
                                    Steel ratio: {result.steel_percentage?.toFixed?.(2)}%
                                  </p>
                                  <p>Area required: {result.steel_area.toFixed(1)} mm²</p>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Bar Selection Section */}
                          {barSel && (
                            <div className="bg-green-50 p-4 rounded-lg border border-green-200">
                              <p className="text-sm text-green-800 font-semibold mb-2">Selected Reinforcement</p>
                              <div className="flex justify-between items-end">
                                <div>
                                  <p className="text-2xl font-bold text-green-900">
                                    {serverNumBars ?? "-"} T{serverDia ?? barDiameter}
                                  </p>
                                  <p className="text-sm text-green-700 mt-1">
                                    Total area: {serverTotalArea ?? "-"} mm²
                                  </p>
                                </div>
                                <div className="text-right text-sm text-green-700">
                                  <p>Links: R{tieDia}-200</p>
                                </div>
                              </div>
                              {result.achorage && (
                                <div className="mt-3 pt-3 border-t border-green-200 grid grid-cols-2 gap-4 text-sm text-green-800">
                                  <div>
                                    <span className="block text-xs uppercase text-green-600 font-bold">Anchorage L</span>
                                    <span className="font-medium">{result.achorage.anch_len} mm</span>
                                  </div>
                                  <div>
                                    <span className="block text-xs uppercase text-green-600 font-bold">Lap Length</span>
                                    <span className="font-medium">{result.achorage.lap_len} mm</span>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* 3D Visualization Component */}
                          <div className="mt-4">
                            <h4 className="text-md font-semibold mb-2">3D View</h4>
                            <Column3DVisualization
                              inputs={{
                                b: b,
                                h: h,
                                N: N,
                                M: mode === "uniaxial" ? M : undefined,
                                Mx: mode === "biaxial" ? Mx : undefined,
                                My: mode === "biaxial" ? My : undefined,
                                cover: cover,
                                tieDia: tieDia,
                              }}
                              results={result}
                              theme="light"
                              columnType={
                                mode === "uniaxial" ? "rectangular" : "rectangular"
                              }
                            />
                          </div>
                        </div>
                      ) : (
                        <p className="text-red-600">{result.message}</p>
                      )}
                    </>
                  ) : (
                    <p className="text-gray-500">
                      No results available.
                    </p>
                  )}
                </div>

                {/* Drawings & Charts */}
                <div className="flex-1 space-y-8 min-w-[600px]">
                  {/* 2D Column Visualization */}
                  <div className="bg-white rounded-lg border p-4">
                    <div className="flex justify-between items-center mb-4">
                      <h3 className="text-lg font-semibold text-gray-800">Section Detail</h3>
                      <button
                        onClick={() => {
                          const memberData = {
                            memberType: "column",
                            config: {
                              width: b,
                              depth: h,
                              cover: cover,
                              barDia: serverDia ?? barDiameter,
                              numBars: serverNumBars ?? 4,
                              tieDia: tieDia
                            },
                            x: 0,
                            y: 0
                          };
                          window.CAD_PENDING_MEMBER = memberData;
                          navigate("/drawing");
                        }}
                        className="bg-amber-500 text-slate-950 font-semibold px-3 py-1 rounded hover:bg-amber-600 transition text-sm"
                      >
                        Export to CAD
                      </button>
                    </div>
                    <div className="p-2">
                      <CadGeneratorDxfView
                        elementId="column-design-1"
                        elementType="column"
                        parameters={{
                          width_mm: Number(b || 300),
                          depth_mm: Number(h || 300),
                          cover_nominal_mm: Number(cover || 35),
                          bar_dia_mm: Number(serverDia ?? barDiameter ?? 16),
                          bar_count: Number(serverNumBars ?? 4),
                          link_dia_mm: Number(tieDia || 8),
                        }}
                        height="460px"
                        title="RC Column Section & Elevation — CAD Generator + MLightCAD"
                      />
                    </div>
                  </div>

                  {/* Chart Section */}
                  <div className="bg-white rounded-lg border p-4">
                    <h3 className="text-lg font-semibold text-gray-800 mb-4">
                      Interaction Diagram
                    </h3>
                    {renderChart("x")}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Chart Section */}
      {/* (Moved to inside Results view above, cleaning up this old commentedout section if any remains) */}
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
  step = "any",
}) => (
  <div>
    <label className="block text-sm font-medium text-gray-700 mb-1">
      {label}
    </label>
    <div className="relative">
      <input
        type={type}
        name={name}
        value={value}
        onChange={onChange}
        step={step}
        className={`${control.base} pr-12`}
      />
      {unit && (
        <span className="absolute right-3 top-2 text-sm text-gray-500">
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
    className={`px-6 py-4 font-medium transition-all flex items-center gap-2 ${active
      ? "text-amber-500 border-b-2 border-amber-500 bg-amber-500/10"
      : "text-gray-600 hover:text-gray-800 hover:bg-gray-50"
      } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
  >
    {icon}
    {children}
  </button>
);

export default ColumnApp;
