import sys
print("Step 1: Imports starting...", flush=True)
from engineering_system.scenario import BuildingScenarioConfig, ScenarioGenerator, generate_building_scenario
print("Step 2: Imports complete.", flush=True)

cfg = BuildingScenarioConfig(
    scenario_id="DEBUG_01",
    n_storeys=1,
    bays_x=[6000.0],
    bays_y=[5000.0],
    grid_labels_x=["A", "B"],
    grid_labels_y=["1", "2"],
    storey_heights=[3500.0],
)
print("Step 3: Config created.", flush=True)

gen = ScenarioGenerator(config=cfg, seed=42, out_dir="outputs_test/debug_scenario")
print("Step 4: Generator initialized.", flush=True)

res = gen.generate()
print(f"Step 5: Generate complete. Success={res.success}, n_members={res.n_members}", flush=True)
