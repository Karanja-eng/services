import { API_BASE } from "../../../config/runtime";
import React, { useState } from "react";
import axios from "axios";
import { Layers } from "lucide-react";
import {
  Section,
  NumberField,
  TextField,
  CheckboxField,
  layout,
} from "../../shared/ui";

const DrainageTakeoffForm = ({ onCalculationComplete }) => {
  const [projectData, setProjectData] = useState({
    project_name: "",
    veg_depth: 0.15,
    has_rock: false,
    rock_start_depth: 0,
    has_planking: false,
    ground_is_level: true,
    site_clearance_area: 0,
    boundary_area: 0,
    road_reinstatement_area: 0,
    pavement_reinstatement_area: 0,
    manholes: [],
    pipes: [],
  });

  const [currentManhole, setCurrentManhole] = useState({
    id: "",
    type: "rect",
    internal_length: 1.5,
    internal_width: 1.5,
    internal_diameter: 1.2,
    invert_level: -2.0,
    ground_level: 0.0,
    bed_thickness: 0.15,
    wall_thickness: 0.15,
    wall_material: "concrete",
    projection_thickness: 0.1,
    slab_thickness: 0.1,
    benching_avg_height: 0.2,
    has_benching: true,
    plaster_thickness: 0.012,
    has_plaster: true,
    cover_length: 0.6,
    cover_width: 0.6,
    cover_type: "heavy_duty",
    has_channel: true,
    channel_length: 1.5,
    has_step_irons: true,
    quantity: 1,
    position_x: 0,
    position_y: 0,
  });

  const [currentPipe, setCurrentPipe] = useState({
    id: "",
    from_point: "",
    to_point: "",
    length: 20.0,
    diameter_mm: 150,
    pipe_material: "upvc",
    trench_depth_start: 1.0,
    trench_depth_end: 1.2,
    trench_width: 0.6,
    bedding_type: "granular",
    surround_thickness: 0.15,
    gradient: 1.0,
    quantity: 1,
  });

  const [activeTab, setActiveTab] = useState("project");
  const [loading, setLoading] = useState(false);

  const addManhole = () => {
    if (!currentManhole.id) {
      alert("Please enter a Manhole ID");
      return;
    }
    setProjectData((prev) => ({
      ...prev,
      manholes: [...prev.manholes, { ...currentManhole }],
    }));
    setCurrentManhole((prev) => ({
      ...prev,
      id: `MH${projectData.manholes.length + 2}`,
      position_y: prev.position_y + 20,
    }));
  };

  const removeManhole = (id) => {
    setProjectData((prev) => ({
      ...prev,
      manholes: prev.manholes.filter((mh) => mh.id !== id),
    }));
  };

  const addPipe = () => {
    if (!currentPipe.id || !currentPipe.from_point || !currentPipe.to_point) {
      alert("Please enter Pipe ID, From and To points");
      return;
    }
    setProjectData((prev) => ({
      ...prev,
      pipes: [...prev.pipes, { ...currentPipe }],
    }));
    setCurrentPipe((prev) => ({
      ...prev,
      id: `P${projectData.pipes.length + 2}`,
    }));
  };

  const removePipe = (id) => {
    setProjectData((prev) => ({
      ...prev,
      pipes: prev.pipes.filter((p) => p.id !== id),
    }));
  };

  const handleCalculate = async () => {
    if (projectData.manholes.length === 0) {
      alert("Please add at least one manhole");
      return;
    }

    setLoading(true);
    try {
      const response = await axios.post(
        "${API_BASE}/manholes_router/calculate",
        projectData
      );
      onCalculationComplete(response.data);
    } catch (error) {
      console.error("Calculation error:", error);
      alert(
        "Error calculating takeoff: " +
        (error.response?.data?.detail || error.message)
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full">
      {/* Tab strip — scrolls on phones instead of wrapping/overflowing. */}
      <div className="-mx-1 mb-4 overflow-x-auto">
        <div className="flex w-max min-w-full gap-1 rounded-xl border border-gray-200 bg-white p-1 dark:border-[#1E305C] dark:bg-[#111C38]">
          {["project", "manholes", "pipes", "ancillary"].map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              aria-current={activeTab === tab ? 'page' : undefined}
              className={`min-h-[44px] shrink-0 rounded-lg px-4 py-2 text-xs font-bold capitalize transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:text-sm ${
                activeTab === tab
                  ? "bg-amber-500 text-slate-950 font-semibold shadow"
                  : "text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Project Details Tab */}
      {activeTab === "project" && (
        <Section
          title="Project details"
          description="Site-wide information used for the excavation and clearance items."
          icon={<Layers size={18} aria-hidden="true" />}
        >
          <div className={layout.formGridWide}>
            <div className="sm:col-span-2">
              <TextField
                label="Project name"
                placeholder="Enter project name"
                value={projectData.project_name}
                onChange={(v) => setProjectData((prev) => ({ ...prev, project_name: v }))}
              />
            </div>
            <NumberField
              label="Vegetable soil depth"
              unit="m"
              step="0.01"
              min={0}
              value={projectData.veg_depth}
              onChange={(v) => setProjectData((prev) => ({ ...prev, veg_depth: parseFloat(v) }))}
            />
            <NumberField
              label="Site clearance area"
              unit="m²"
              step="0.01"
              min={0}
              value={projectData.site_clearance_area}
              onChange={(v) => setProjectData((prev) => ({ ...prev, site_clearance_area: parseFloat(v) }))}
            />
            {projectData.has_rock && (
              <NumberField
                label="Rock starts at depth from GL"
                unit="m"
                step="0.1"
                min={0}
                value={projectData.rock_start_depth}
                onChange={(v) => setProjectData((prev) => ({ ...prev, rock_start_depth: parseFloat(v) }))}
              />
            )}
          </div>

          <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-3">
            <CheckboxField
              label="Extra over for rock"
              checked={projectData.has_rock}
              onChange={(checked) => setProjectData((prev) => ({ ...prev, has_rock: checked }))}
            />
            <CheckboxField
              label="Planking / strutting / dewatering"
              checked={projectData.has_planking}
              onChange={(checked) => setProjectData((prev) => ({ ...prev, has_planking: checked }))}
            />
            <CheckboxField
              label="Ground is level"
              checked={projectData.ground_is_level}
              onChange={(checked) => setProjectData((prev) => ({ ...prev, ground_is_level: checked }))}
            />
          </div>
        </Section>
      )}

      {/* Manholes Tab */}
      {activeTab === "manholes" && (
        <div className="space-y-6">
          <h2 className="text-xl font-semibold text-gray-700 mb-4">
            Manhole Details
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-gray-50 dark:bg-[#1E305C] rounded">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Manhole ID
              </label>
              <input
                type="text"
                value={currentManhole.id}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({ ...prev, id: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                placeholder="e.g., MH1"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Type
              </label>
              <select
                value={currentManhole.type}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    type: e.target.value,
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="rect">Rectangular</option>
                <option value="square">Square</option>
                <option value="circ">Circular</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Wall Material
              </label>
              <select
                value={currentManhole.wall_material}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    wall_material: e.target.value,
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="concrete">Concrete</option>
                <option value="stone">Stone Masonry</option>
                <option value="precast">Precast Rings</option>
              </select>
            </div>

            {currentManhole.type === "circ" ? (
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Internal Diameter (m)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={currentManhole.internal_diameter}
                  onChange={(e) =>
                    setCurrentManhole((prev) => ({
                      ...prev,
                      internal_diameter: parseFloat(e.target.value),
                    }))
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Internal Length (m)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={currentManhole.internal_length}
                    onChange={(e) =>
                      setCurrentManhole((prev) => ({
                        ...prev,
                        internal_length: parseFloat(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Internal Width (m)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={currentManhole.internal_width}
                    onChange={(e) =>
                      setCurrentManhole((prev) => ({
                        ...prev,
                        internal_width: parseFloat(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Ground Level (m)
              </label>
              <input
                type="number"
                step="0.1"
                value={currentManhole.ground_level}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    ground_level: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Invert Level (m)
              </label>
              <input
                type="number"
                step="0.1"
                value={currentManhole.invert_level}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    invert_level: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Bed Thickness (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentManhole.bed_thickness}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    bed_thickness: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Wall Thickness (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentManhole.wall_thickness}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    wall_thickness: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Slab Thickness (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentManhole.slab_thickness}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    slab_thickness: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Cover Size (L x W) m
              </label>
              <div className="flex space-x-2">
                <input
                  type="number"
                  step="0.1"
                  value={currentManhole.cover_length}
                  onChange={(e) =>
                    setCurrentManhole((prev) => ({
                      ...prev,
                      cover_length: parseFloat(e.target.value),
                    }))
                  }
                  className="w-1/2 px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="L"
                />
                <input
                  type="number"
                  step="0.1"
                  value={currentManhole.cover_width}
                  onChange={(e) =>
                    setCurrentManhole((prev) => ({
                      ...prev,
                      cover_width: parseFloat(e.target.value),
                    }))
                  }
                  className="w-1/2 px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="W"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Position X (m)
              </label>
              <input
                type="number"
                step="1"
                value={currentManhole.position_x}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    position_x: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Position Y (m)
              </label>
              <input
                type="number"
                step="1"
                value={currentManhole.position_y}
                onChange={(e) =>
                  setCurrentManhole((prev) => ({
                    ...prev,
                    position_y: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="md:col-span-3">
              <button
                onClick={addManhole}
                className="w-full bg-amber-500 text-slate-950 font-semibold py-2 px-4 rounded hover:bg-amber-600 transition"
              >
                Add Manhole
              </button>
            </div>
          </div>

          {/* Manholes List */}
          {projectData.manholes.length > 0 && (
            <div className="mt-6">
              <h3 className="text-lg font-semibold text-gray-700 mb-3">
                Added Manholes
              </h3>
              <div className="space-y-2">
                {projectData.manholes.map((mh, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between items-center p-3 bg-gray-50 rounded"
                  >
                    <span className="font-medium">{mh.id}</span>
                    <span className="text-sm text-gray-600">
                      {mh.type === "circ" ? (
                        `Circular Ø${mh.internal_diameter}m`
                      ) : (
                        `Rect ${mh.internal_length}x${mh.internal_width}m`
                      )}
                      | IL: {mh.invert_level}m
                    </span>
                    <button
                      onClick={() => removeManhole(mh.id)}
                      className="text-red-600 hover:text-red-800"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pipes Tab */}
      {activeTab === "pipes" && (
        <div className="space-y-6">
          <h2 className="text-xl font-semibold text-gray-700 mb-4">
            Pipe Details
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-gray-50 dark:bg-[#1E305C] rounded">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Pipe ID
              </label>
              <input
                type="text"
                value={currentPipe.id}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, id: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
                placeholder="e.g., P1"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                From Manhole
              </label>
              <select
                value={currentPipe.from_point}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, from_point: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="">Select Manhole</option>
                {projectData.manholes.map((mh) => (
                  <option key={mh.id} value={mh.id}>
                    {mh.id}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                To Manhole
              </label>
              <select
                value={currentPipe.to_point}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, to_point: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="">Select Manhole</option>
                {projectData.manholes.map((mh) => (
                  <option key={mh.id} value={mh.id}>
                    {mh.id}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Length (m)
              </label>
              <input
                type="number"
                step="0.1"
                value={currentPipe.length}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, length: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Diameter (mm)
              </label>
              <input
                type="number"
                step="1"
                value={currentPipe.diameter_mm}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, diameter_mm: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Material
              </label>
              <select
                value={currentPipe.pipe_material}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, pipe_material: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="upvc">uPVC</option>
                <option value="pcc">Concrete (PCC)</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Trench Depth Start (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentPipe.trench_depth_start}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, trench_depth_start: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Trench Depth End (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentPipe.trench_depth_end}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, trench_depth_end: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Trench Width (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentPipe.trench_width}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, trench_width: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Bedding Type
              </label>
              <select
                value={currentPipe.bedding_type}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, bedding_type: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="granular">Granular</option>
                <option value="sand">Sand</option>
                <option value="concrete_bed">Concrete Bed</option>
                <option value="concrete_surround">Concrete Surround</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Surround Thickness (m)
              </label>
              <input
                type="number"
                step="0.01"
                value={currentPipe.surround_thickness}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, surround_thickness: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Gradient (%)
              </label>
              <input
                type="number"
                step="0.1"
                value={currentPipe.gradient}
                onChange={(e) =>
                  setCurrentPipe((prev) => ({ ...prev, gradient: parseFloat(e.target.value) }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="md:col-span-3">
              <button
                onClick={addPipe}
                className="w-full bg-amber-500 text-slate-950 font-semibold py-2 px-4 rounded hover:bg-amber-600 transition"
              >
                Add Pipe Run
              </button>
            </div>
          </div>

          {/* Pipes List */}
          {projectData.pipes.length > 0 && (
            <div className="mt-6">
              <h3 className="text-lg font-semibold text-gray-700 mb-3">
                Added Pipes
              </h3>
              <div className="space-y-2">
                {projectData.pipes.map((pipe, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between items-center p-3 bg-gray-50 rounded"
                  >
                    <span className="font-medium">{pipe.id}</span>
                    <span className="text-sm text-gray-600">
                      {pipe.from_point} → {pipe.to_point} | Ø{pipe.diameter_mm}
                      mm | {pipe.length}m | {pipe.pipe_material.toUpperCase()}
                    </span>
                    <button
                      onClick={() => removePipe(pipe.id)}
                      className="text-red-600 hover:text-red-800"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Ancillary Works Tab */}
      {activeTab === "ancillary" && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-gray-700 mb-4">
            Ancillary Works
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Boundary Area (m²)
              </label>
              <input
                type="number"
                step="0.01"
                value={projectData.boundary_area}
                onChange={(e) =>
                  setProjectData((prev) => ({
                    ...prev,
                    boundary_area: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Road Reinstatement Area (m²)
              </label>
              <input
                type="number"
                step="0.01"
                value={projectData.road_reinstatement_area}
                onChange={(e) =>
                  setProjectData((prev) => ({
                    ...prev,
                    road_reinstatement_area: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Pavement Reinstatement Area (m²)
              </label>
              <input
                type="number"
                step="0.01"
                value={projectData.pavement_reinstatement_area}
                onChange={(e) =>
                  setProjectData((prev) => ({
                    ...prev,
                    pavement_reinstatement_area: parseFloat(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div className="mt-6 p-4 bg-amber-500/10 border border-amber-500/20 rounded">
            <h3 className="font-semibold text-blue-900 mb-2">
              Note on Ancillary Works
            </h3>
            <p className="text-sm text-blue-800">
              These items cover reinstatement works required after drainage
              installation, including:
            </p>
            <ul className="list-disc list-inside text-sm text-blue-800 mt-2 space-y-1">
              <li>
                Road and carriageway reinstatement with appropriate surfacing
              </li>
              <li>Pavement and footway reinstatement</li>
              <li>Kerb replacement and realignment</li>
              <li>Boundary fence or wall restoration if affected</li>
            </ul>
          </div>
        </div>
      )}

      {/* Calculate Button */}
      <div className="mt-8 flex justify-end space-x-4">
        <button
          onClick={() => {
            if (window.confirm("Are you sure you want to clear all data?")) {
              setProjectData({
                project_name: "",
                veg_depth: 0.15,
                has_rock: false,
                rock_start_depth: 0,
                has_planking: false,
                ground_is_level: true,
                site_clearance_area: 0,
                boundary_area: 0,
                road_reinstatement_area: 0,
                pavement_reinstatement_area: 0,
                manholes: [],
                pipes: [],
              });
            }
          }}
          className="px-6 py-3 bg-gray-200 text-gray-700 rounded hover:bg-gray-300 transition"
        >
          Clear All
        </button>

        <button
          onClick={handleCalculate}
          disabled={loading}
          className={`px-8 py-3 rounded font-semibold transition ${loading
            ? "bg-gray-400 cursor-not-allowed"
            : "bg-green-600 text-white hover:bg-green-700"
            }`}
        >
          {loading ? "Calculating..." : "Calculate Takeoff"}
        </button>
      </div>

      {/* Summary */}
      <div className="mt-6 p-4 bg-gray-50 dark:bg-[#111C38] rounded">
        <h3 className="font-semibold text-gray-700 mb-2">Project Summary</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <span className="text-gray-600">Manholes:</span>
            <span className="ml-2 font-semibold">
              {projectData.manholes.length}
            </span>
          </div>
          <div>
            <span className="text-gray-600">Pipe Runs:</span>
            <span className="ml-2 font-semibold">
              {projectData.pipes.length}
            </span>
          </div>
          <div>
            <span className="text-gray-600">Total Pipe Length:</span>
            <span className="ml-2 font-semibold">
              {projectData.pipes
                .reduce((sum, p) => sum + p.length * p.quantity, 0)
                .toFixed(1)}
              m
            </span>
          </div>
          <div>
            <span className="text-gray-600">Status:</span>
            <span className="ml-2 font-semibold text-green-600">
              {projectData.manholes.length > 0 ? "Ready" : "Add manholes"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DrainageTakeoffForm;
