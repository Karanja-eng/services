// /src/bim/library/BIMLibrary.js
// Family registry: every Cad_Generator engine is registered here as a parametric BIM family.

export const BIM_FAMILIES = [
  // STRUCTURAL
  { id: 'rc_beam', category: 'Structural', label: 'RC Beam', endpoint: '/api/cad-gen/beam',
    params_schema: { width: { type: 'number', default: 300, unit: 'mm' }, depth: { type: 'number', default: 600, unit: 'mm' }, span: { type: 'number', default: 5000, unit: 'mm' } } },
  { id: 'rc_column', category: 'Structural', label: 'RC Column', endpoint: '/api/cad-gen/column',
    params_schema: { width: { type: 'number', default: 300, unit: 'mm' }, depth: { type: 'number', default: 300, unit: 'mm' }, height: { type: 'number', default: 3000, unit: 'mm' } } },
  { id: 'slab_plan', category: 'Structural', label: 'Slab Panel', endpoint: '/api/cad-gen/slab',
    params_schema: { lx: { type: 'number', default: 4000, unit: 'mm' }, ly: { type: 'number', default: 5000, unit: 'mm' }, thickness: { type: 'number', default: 150, unit: 'mm' } } },
  { id: 'strip_footing', category: 'Structural', label: 'Strip Footing', endpoint: '/api/cad-gen/strip_footing',
    params_schema: { width: { type: 'number', default: 600, unit: 'mm' }, depth: { type: 'number', default: 300, unit: 'mm' } } },
  { id: 'pad_footing', category: 'Structural', label: 'Pad Footing', endpoint: '/api/cad-gen/pad_footing',
    params_schema: { lx: { type: 'number', default: 1200, unit: 'mm' }, ly: { type: 'number', default: 1200, unit: 'mm' } } },
  { id: 'stair', category: 'Structural', label: 'Stair (U-flight)', endpoint: '/api/cad-gen/stair',
    params_schema: { flights: { type: 'number', default: 2 }, rise: { type: 'number', default: 150, unit: 'mm' }, going: { type: 'number', default: 250, unit: 'mm' }, width: { type: 'number', default: 1200, unit: 'mm' } } },

  // ROOFS (top 8 most common registered here; the rest can be added via registerFamily)
  { id: 'roof_hip', category: 'Roofs', label: 'Hip Roof', endpoint: '/api/cad-gen/roof/hip',
    params_schema: { span: { type: 'number', default: 8000, unit: 'mm' }, pitch: { type: 'number', default: 30, unit: '°' } } },
  { id: 'roof_gable', category: 'Roofs', label: 'Gable Roof', endpoint: '/api/cad-gen/roof/gable',
    params_schema: { span: { type: 'number', default: 8000, unit: 'mm' }, pitch: { type: 'number', default: 30, unit: '°' } } },
  { id: 'roof_flat', category: 'Roofs', label: 'Flat Roof', endpoint: '/api/cad-gen/roof/flat',
    params_schema: { lx: { type: 'number', default: 8000, unit: 'mm' }, ly: { type: 'number', default: 10000, unit: 'mm' } } },
  { id: 'roof_mansard', category: 'Roofs', label: 'Mansard Roof', endpoint: '/api/cad-gen/roof/mansard',
    params_schema: { span: { type: 'number', default: 8000, unit: 'mm' } } },

  // SANITATION
  { id: 'manhole_ic', category: 'Sanitation', label: 'Inspection Chamber', endpoint: '/api/cad-gen/sanitation/inspection_chamber',
    params_schema: { depth: { type: 'number', default: 1200, unit: 'mm' }, internal_dia: { type: 'number', default: 600, unit: 'mm' } } },
  { id: 'manhole_box', category: 'Sanitation', label: 'Box Manhole', endpoint: '/api/cad-gen/sanitation/box',
    params_schema: { depth: { type: 'number', default: 1500, unit: 'mm' }, width: { type: 'number', default: 900, unit: 'mm' } } },
  { id: 'septic_2chamber', category: 'Sanitation', label: 'Septic Tank (2-ch)', endpoint: '/api/cad-gen/sanitation/septic_tank_two_chamber',
    params_schema: { capacity: { type: 'number', default: 3000, unit: 'L' } } },
  { id: 'abr', category: 'Sanitation', label: 'Anaerobic Baffled Reactor', endpoint: '/api/cad-gen/sanitation/anaerobic_baffled_reactor',
    params_schema: { capacity: { type: 'number', default: 5000, unit: 'L' } } },
  { id: 'soak_pit', category: 'Sanitation', label: 'Soak Pit', endpoint: '/api/cad-gen/sanitation/soak_pit',
    params_schema: { depth: { type: 'number', default: 2000, unit: 'mm' }, dia: { type: 'number', default: 1500, unit: 'mm' } } },
  { id: 'biodigester_fd', category: 'Sanitation', label: 'Biodigester (Fixed Dome)', endpoint: '/api/cad-gen/sanitation/biodigester_fixed_dome',
    params_schema: { capacity: { type: 'number', default: 6000, unit: 'L' } } },
  { id: 'biodigester_tb', category: 'Sanitation', label: 'Biodigester (Tubular)', endpoint: '/api/cad-gen/sanitation/biodigester_tubular_bag',
    params_schema: { capacity: { type: 'number', default: 4000, unit: 'L' } } },
  { id: 'leach_trench', category: 'Sanitation', label: 'Leach Trench', endpoint: '/api/cad-gen/sanitation/leach_trench',
    params_schema: { length: { type: 'number', default: 10000, unit: 'mm' }, depth: { type: 'number', default: 1200, unit: 'mm' } } },

  // WATER
  { id: 'water_tank', category: 'Water', label: 'Water Tank (BS8007)', endpoint: '/api/cad-gen/water_tank',
    params_schema: { capacity: { type: 'number', default: 10000, unit: 'L' }, shape: { type: 'select', options: ['rectangular', 'circular'], default: 'rectangular' } } },

  // CIVIL
  { id: 'paving_road', category: 'Civil', label: 'Road Pavement Section', endpoint: '/api/cad-gen/pavement/road',
    params_schema: { width: { type: 'number', default: 7000, unit: 'mm' } } },
  { id: 'paving_footpath', category: 'Civil', label: 'Footpath Section', endpoint: '/api/cad-gen/pavement/footpath',
    params_schema: { width: { type: 'number', default: 1500, unit: 'mm' } } },
  { id: 'v_drain', category: 'Civil', label: 'V-Drain', endpoint: '/api/cad-gen/civil/v_drain',
    params_schema: { depth: { type: 'number', default: 300, unit: 'mm' }, width: { type: 'number', default: 600, unit: 'mm' } } },
]

export class BIMLibrary {
  constructor(families = BIM_FAMILIES) {
    this.families = [...families]
  }

  /** Add a family at runtime (e.g. the remaining roof types loaded dynamically). Replaces an existing id. */
  registerFamily(family) {
    if (!family || !family.id || !family.endpoint || !family.category) {
      throw new Error('registerFamily: id, category and endpoint are required')
    }
    const i = this.families.findIndex(f => f.id === family.id)
    if (i >= 0) this.families[i] = family
    else this.families.push(family)
  }

  getFamily(familyId) {
    return this.families.find(f => f.id === familyId) || null
  }

  getFamilies(category = null) {
    return category ? this.families.filter(f => f.category === category) : this.families
  }

  getCategories() {
    return [...new Set(this.families.map(f => f.category))]
  }

  /** Default parameter values for a family, as a plain object. */
  getDefaultParams(familyId) {
    const family = this.getFamily(familyId)
    if (!family) throw new Error(`Unknown family: ${familyId}`)
    const out = {}
    for (const [key, spec] of Object.entries(family.params_schema || {})) {
      out[key] = spec.default
    }
    return out
  }

  /** Calls the family's endpoint and returns the DXF file as a Blob. */
  async generateDXF(familyId, params) {
    const family = this.getFamily(familyId)
    if (!family) throw new Error(`Unknown family: ${familyId}`)
    const res = await fetch(family.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    if (!res.ok) {
      let detail = res.statusText
      try {
        const body = await res.json()
        if (body && body.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
      } catch (_) { /* response was not JSON */ }
      throw new Error(`DXF gen failed: ${detail}`)
    }
    return res.blob()
  }
}

export const bimLibrary = new BIMLibrary()
