import type {
  BIMElement,
  BIMModel,
  BIMStoreAPI,
  BoreholeLabTest,
  BoreholeLayer,
  BoreholeLog,
  BoreholeSample,
  ChangeSet,
  Command,
  GridLine,
  GroundwaterObs,
  Id,
  ProjectMeta,
  SiteAttestation,
  SiteBorehole,
  SiteCalibration,
  SiteCrs,
  SiteFootprint,
  SiteGeotech,
  SiteModel,
  SitePlot,
  SitePlotVertex,
  SiteProvenance,
  SiteStation,
  SiteTerrain,
  SoilParamSet,
  SourceFile,
  SptReading,
  Storey,
  UnresolvedItem,
} from './bim-contract';

let _seq = 1;
export function newId(prefix = 'el'): Id {
  return `${prefix}_${(_seq++).toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyMeta(): ProjectMeta {
  return {
    name: 'Untitled Project',
    location: '',
    client: '',
    ncaProjectNumber: '',
    date: new Date().toISOString().slice(0, 10),
    author: '',
    revision: 'A',
    description: '',
    custom: {},
  };
}

export function emptyModel(meta?: Partial<ProjectMeta> | string): BIMModel {
  const m = typeof meta === 'string' ? { name: meta } : meta;
  return {
    schema: 'fundi.bim.v1',
    id: newId('proj'),
    meta: { ...emptyMeta(), ...(m ?? {}) },
    storeys: [{ id: 'storey_0', name: 'Ground Floor', index: 0, elevation: 0, height: 3.0 }],
    elements: [],
    grids: [],
    sourceFiles: [],
    materials: {},
    unresolved: [],
  };
}

const clone = <T>(v: T): T => structuredClone(v);

function emptyChanges(): ChangeSet {
  return { added: [], updated: [], removed: [] };
}

function mergeChanges(a: ChangeSet, b: ChangeSet): ChangeSet {
  const added = new Set(a.added);
  const updated = new Set(a.updated);
  const removed = new Set(a.removed);
  for (const id of b.added) {
    removed.delete(id);
    added.add(id);
  }
  for (const id of b.updated) {
    if (!added.has(id)) updated.add(id);
  }
  for (const id of b.removed) {
    if (added.has(id)) added.delete(id);
    else {
      updated.delete(id);
      removed.add(id);
    }
  }
  return {
    added: [...added],
    updated: [...updated],
    removed: [...removed],
    storeysChanged: Boolean(a.storeysChanged || b.storeysChanged),
    metaChanged: Boolean(a.metaChanged || b.metaChanged),
    gridsChanged: Boolean(a.gridsChanged || b.gridsChanged),
    siteChanged: Boolean(a.siteChanged || b.siteChanged),
  };
}

function ensureSite(model: BIMModel): SiteModel {
  return model.site
    ? clone(model.site)
    : { crs: { horizontalEpsg: 32737, verticalDatum: 'EGM96' }, stations: [], boreholes: [] };
}

function ensureGeotech(site: SiteModel): SiteGeotech {
  if (!site.geotech) site.geotech = { logs: [], paramSets: [] };
  return site.geotech;
}

/** Deterministic FNV-1a hash of geotech source logs + paramSet values for staleness checks. */
export function computeGeotechSourceHash(logs: ReadonlyArray<BoreholeLog>, ps: Omit<SoilParamSet, 'version'>): string {
  const relevantLogs = ps.source.boreholeIds.length
    ? logs.filter(l => ps.source.boreholeIds.includes(l.boreholeId))
    : logs;
  const payload = JSON.stringify({
    logs: relevantLogs,
    source: ps.source,
    gamma: ps.gamma,
    gammaSat: ps.gammaSat,
    cPrime: ps.cPrime,
    phiPrime: ps.phiPrime,
    cu: ps.cu,
    allowableBearingKpa: ps.allowableBearingKpa ?? null,
    gwtDepthM: ps.gwtDepthM,
  });
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function refreshParamSetHashes(geotech: SiteGeotech, affectedBoreholeId?: Id): void {
  geotech.paramSets = geotech.paramSets.map(ps => {
    if (
      affectedBoreholeId &&
      ps.source.boreholeIds.length > 0 &&
      !ps.source.boreholeIds.includes(affectedBoreholeId)
    ) {
      return ps;
    }
    return { ...ps, version: computeGeotechSourceHash(geotech.logs, ps) };
  });
}

export const Commands = {
  addElements(elements: BIMElement[], label = 'Add elements'): Command {
    const items = clone(elements);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const existing = new Set(next.elements.map(e => e.id));
        const added: Id[] = [];
        for (const el of items) {
          if (!existing.has(el.id)) {
            next.elements.push(clone(el));
            existing.add(el.id);
            added.push(el.id);
          }
        }
        return { model: next, changes: { added, updated: [], removed: [] } };
      },
    };
  },

  updateElements(
    patches: Array<{ id: Id; patch: Partial<BIMElement> }>,
    label = 'Update elements',
  ): Command {
    const list = clone(patches);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const map = new Map(list.map(p => [p.id, p.patch]));
        const updated: Id[] = [];
        next.elements = next.elements.map(el => {
          const patch = map.get(el.id);
          if (!patch) return el;
          updated.push(el.id);
          return { ...el, ...clone(patch), id: el.id } as BIMElement;
        });
        return { model: next, changes: { added: [], updated, removed: [] } };
      },
    };
  },

  removeElements(ids: Id[], label = 'Remove elements'): Command {
    const set = new Set(ids);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const removed: Id[] = [];
        next.elements = next.elements.filter(el => {
          if (set.has(el.id)) {
            removed.push(el.id);
            return false;
          }
          return true;
        });
        return { model: next, changes: { added: [], updated: [], removed } };
      },
    };
  },

  addStorey(storey: Storey, label = 'Add storey'): Command {
    const s = clone(storey);
    return {
      label,
      apply(model) {
        const next = clone(model);
        if (!next.storeys.some(x => x.id === s.id)) next.storeys.push(clone(s));
        return { model: next, changes: { ...emptyChanges(), storeysChanged: true } };
      },
    };
  },

  updateStorey(id: Id, patch: Partial<Storey>, label = 'Update storey'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        next.storeys = next.storeys.map(s => (s.id === id ? { ...s, ...clone(p), id } : s));
        return { model: next, changes: { ...emptyChanges(), storeysChanged: true } };
      },
    };
  },

  removeStorey(id: Id, moveToStoreyId?: Id, label = 'Remove storey'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        next.storeys = next.storeys.filter(s => s.id !== id);
        const updated: Id[] = [];
        const removed: Id[] = [];
        if (moveToStoreyId && moveToStoreyId !== id) {
          next.elements = next.elements.map(el => {
            if (el.storeyId === id) {
              updated.push(el.id);
              return { ...el, storeyId: moveToStoreyId };
            }
            return el;
          });
        }
        return { model: next, changes: { added: [], updated, removed, storeysChanged: true } };
      },
    };
  },

  updateMeta(patch: Partial<ProjectMeta>, label = 'Update metadata'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        next.meta = { ...next.meta, ...clone(p) };
        return { model: next, changes: { ...emptyChanges(), metaChanged: true } };
      },
    };
  },

  setGrids(grids: GridLine[], label = 'Set grids'): Command {
    const g = clone(grids);
    return {
      label,
      apply(model) {
        const next = clone(model);
        next.grids = clone(g);
        return { model: next, changes: { ...emptyChanges(), gridsChanged: true } };
      },
    };
  },

  setSourceFiles(files: SourceFile[], label = 'Set source files'): Command {
    const f = clone(files);
    return {
      label,
      apply(model) {
        const next = clone(model);
        next.sourceFiles = clone(f);
        return { model: next, changes: { ...emptyChanges(), metaChanged: true } };
      },
    };
  },

  setUnresolved(items: UnresolvedItem[], label = 'Set unresolved items'): Command {
    const u = clone(items);
    return {
      label,
      apply(model) {
        const next = clone(model);
        next.unresolved = clone(u);
        return { model: next, changes: emptyChanges() };
      },
    };
  },

  setSiteCrs(crs: SiteCrs, label = 'Set site CRS'): Command {
    const c = clone(crs);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        site.crs = clone(c);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  setPlot(plot: SitePlot | undefined, label = 'Set site plot'): Command {
    const p = plot ? clone(plot) : undefined;
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        if (p) site.plot = clone(p);
        else delete site.plot;
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  editPlotVertex(
    vertexId: Id,
    patch: Partial<Omit<SitePlotVertex, 'id'>>,
    label = 'Edit plot vertex',
  ): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        if (site.plot) {
          site.plot = {
            ...site.plot,
            vertices: site.plot.vertices.map(v => (v.id === vertexId ? { ...v, ...clone(p), id: v.id } : v)),
          };
        }
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addStation(station: SiteStation, label = 'Add survey station'): Command {
    const s = clone(station);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        if (!site.stations.some(x => x.id === s.id)) site.stations.push(clone(s));
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateStation(id: Id, patch: Partial<Omit<SiteStation, 'id'>>, label = 'Update survey station'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        site.stations = site.stations.map(s => (s.id === id ? { ...s, ...clone(p), id } : s));
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeStation(id: Id, label = 'Remove survey station'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        site.stations = site.stations.filter(s => s.id !== id);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addBorehole(borehole: SiteBorehole, label = 'Add borehole'): Command {
    const b = clone(borehole);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        if (!site.boreholes.some(x => x.id === b.id)) site.boreholes.push(clone(b));
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateBorehole(id: Id, patch: Partial<Omit<SiteBorehole, 'id'>>, label = 'Update borehole'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        site.boreholes = site.boreholes.map(b => (b.id === id ? { ...b, ...clone(p), id } : b));
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeBorehole(id: Id, label = 'Remove borehole'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        site.boreholes = site.boreholes.filter(b => b.id !== id);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  placeFootprint(footprint: SiteFootprint, label = 'Place building footprint'): Command {
    const fp = clone(footprint);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const list = site.footprints ?? [];
        const idx = list.findIndex(x => x.id === fp.id);
        if (idx >= 0) list[idx] = clone(fp);
        else list.push(clone(fp));
        site.footprints = list;
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  setSiteTerrain(terrain: SiteTerrain | undefined, label = 'Set site terrain'): Command {
    const t = terrain ? clone(terrain) : undefined;
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        if (t) site.terrain = clone(t);
        else delete site.terrain;
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  setSiteCalibration(calibration: SiteCalibration, label = 'Set site calibration'): Command {
    const cal = clone(calibration);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        site.crs = { ...site.crs, calibration: clone(cal) };
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  clearSiteCalibration(label = 'Clear site calibration'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const { calibration: _removed, ...restCrs } = site.crs;
        site.crs = restCrs;
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  upgradeProvenance(
    ids: Id[],
    to: 'field-verified' | 'cadastral',
    attestation: SiteAttestation,
    label = 'Upgrade site provenance',
  ): Command {
    const idSet = new Set(ids);
    const att = clone(attestation);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const fromSet: SiteProvenance[] = [];
        const matchedIds: Id[] = [];

        if (site.plot) {
          if (idSet.has(site.plot.id)) {
            fromSet.push(site.plot.provenance);
            matchedIds.push(site.plot.id);
          }
          for (const v of site.plot.vertices) {
            if (idSet.has(v.id)) {
              fromSet.push(v.provenance);
              matchedIds.push(v.id);
            }
          }
        }
        for (const s of site.stations) {
          if (idSet.has(s.id)) {
            fromSet.push(s.provenance);
            matchedIds.push(s.id);
          }
        }
        for (const b of site.boreholes) {
          if (idSet.has(b.id)) {
            fromSet.push(b.provenance);
            matchedIds.push(b.id);
          }
        }
        for (const sf of site.terrain?.surfaces ?? []) {
          if (idSet.has(sf.id)) {
            fromSet.push(sf.provenance);
            matchedIds.push(sf.id);
          }
        }

        const hasMapDerived = fromSet.includes('map-derived');
        const hasValidAttestation =
          Boolean(att?.by?.trim()) && Boolean(att?.date?.trim()) && Boolean(att?.ref?.trim());
        if (hasMapDerived && !hasValidAttestation) {
          throw new Error('Attestation (by, date, ref) is required to upgrade map-derived geometry');
        }
        if (!hasValidAttestation) {
          throw new Error('Attestation (by, date, ref) is required');
        }

        if (site.plot) {
          if (idSet.has(site.plot.id)) {
            site.plot = { ...site.plot, provenance: to, attestation: clone(att) };
          }
          site.plot = {
            ...site.plot,
            vertices: site.plot.vertices.map(v => (idSet.has(v.id) ? { ...v, provenance: to } : v)),
          };
        }
        site.stations = site.stations.map(s => (idSet.has(s.id) ? { ...s, provenance: to } : s));
        site.boreholes = site.boreholes.map(b => (idSet.has(b.id) ? { ...b, provenance: to } : b));
        if (site.terrain?.surfaces) {
          site.terrain = {
            ...site.terrain,
            surfaces: site.terrain.surfaces.map(sf => (idSet.has(sf.id) ? { ...sf, provenance: to } : sf)),
          };
        }

        const audit = site.audit ? [...site.audit] : [];
        audit.push({
          id: newId('audit'),
          timestamp: new Date().toISOString(),
          action: 'upgrade_provenance',
          targetIds: matchedIds,
          fromProvenances: [...new Set(fromSet)],
          toProvenance: to,
          attestation: clone(att),
        });
        site.audit = audit;
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addBoreholeLog(log: BoreholeLog, label = 'Add borehole log'): Command {
    const l = clone(log);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        if (!geo.logs.some(x => x.boreholeId === l.boreholeId)) geo.logs.push(clone(l));
        refreshParamSetHashes(geo, l.boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateBoreholeLog(boreholeId: Id, patch: Partial<Omit<BoreholeLog, 'boreholeId'>>, label = 'Update borehole log'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l => (l.boreholeId === boreholeId ? { ...l, ...clone(p), boreholeId } : l));
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeBoreholeLog(boreholeId: Id, label = 'Remove borehole log'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.filter(l => l.boreholeId !== boreholeId);
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addBoreholeLayer(boreholeId: Id, layer: BoreholeLayer, label = 'Add borehole layer'): Command {
    const lay = clone(layer);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, layers: [...l.layers, clone(lay)] } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateBoreholeLayer(boreholeId: Id, layerId: Id, patch: Partial<Omit<BoreholeLayer, 'id'>>, label = 'Update borehole layer'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId
            ? { ...l, layers: l.layers.map(x => (x.id === layerId ? { ...x, ...clone(p), id: layerId } : x)) }
            : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeBoreholeLayer(boreholeId: Id, layerId: Id, label = 'Remove borehole layer'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, layers: l.layers.filter(x => x.id !== layerId) } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addSptReading(boreholeId: Id, spt: SptReading, label = 'Add SPT reading'): Command {
    const item = clone(spt);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l => (l.boreholeId === boreholeId ? { ...l, spt: [...l.spt, clone(item)] } : l));
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateSptReading(boreholeId: Id, index: number, patch: Partial<SptReading>, label = 'Update SPT reading'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId
            ? { ...l, spt: l.spt.map((x, i) => (i === index ? { ...x, ...clone(p) } : x)) }
            : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeSptReading(boreholeId: Id, index: number, label = 'Remove SPT reading'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, spt: l.spt.filter((_, i) => i !== index) } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addBoreholeSample(boreholeId: Id, sample: BoreholeSample, label = 'Add sample'): Command {
    const item = clone(sample);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, samples: [...l.samples, clone(item)] } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateBoreholeSample(boreholeId: Id, sampleId: Id, patch: Partial<Omit<BoreholeSample, 'id'>>, label = 'Update sample'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId
            ? { ...l, samples: l.samples.map(x => (x.id === sampleId ? { ...x, ...clone(p), id: sampleId } : x)) }
            : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeBoreholeSample(boreholeId: Id, sampleId: Id, label = 'Remove sample'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, samples: l.samples.filter(x => x.id !== sampleId) } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addLabTest(boreholeId: Id, test: BoreholeLabTest, label = 'Add lab test'): Command {
    const item = clone(test);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, labTests: [...l.labTests, clone(item)] } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateLabTest(boreholeId: Id, testId: Id, patch: Partial<Omit<BoreholeLabTest, 'id'>>, label = 'Update lab test'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId
            ? { ...l, labTests: l.labTests.map(x => (x.id === testId ? { ...x, ...clone(p), id: testId } : x)) }
            : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeLabTest(boreholeId: Id, testId: Id, label = 'Remove lab test'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, labTests: l.labTests.filter(x => x.id !== testId) } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  addGwObs(boreholeId: Id, obs: GroundwaterObs, label = 'Add GW observation'): Command {
    const item = clone(obs);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, gwObs: [...l.gwObs, clone(item)] } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateGwObs(boreholeId: Id, index: number, patch: Partial<GroundwaterObs>, label = 'Update GW observation'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId
            ? { ...l, gwObs: l.gwObs.map((x, i) => (i === index ? { ...x, ...clone(p) } : x)) }
            : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeGwObs(boreholeId: Id, index: number, label = 'Remove GW observation'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.logs = geo.logs.map(l =>
          l.boreholeId === boreholeId ? { ...l, gwObs: l.gwObs.filter((_, i) => i !== index) } : l,
        );
        refreshParamSetHashes(geo, boreholeId);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  createSoilParamSet(paramSet: Omit<SoilParamSet, 'version'> & { version?: string }, label = 'Create soil param set'): Command {
    const ps = clone(paramSet);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        const version = computeGeotechSourceHash(geo.logs, ps);
        geo.paramSets = [...geo.paramSets.filter(x => x.id !== ps.id), { ...clone(ps), version }];
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  updateSoilParamSet(id: Id, patch: Partial<Omit<SoilParamSet, 'id'>>, label = 'Update soil param set'): Command {
    const p = clone(patch);
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.paramSets = geo.paramSets.map(x => {
          if (x.id !== id) return x;
          const merged = { ...x, ...clone(p), id };
          return { ...merged, version: computeGeotechSourceHash(geo.logs, merged) };
        });
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  removeSoilParamSet(id: Id, label = 'Remove soil param set'): Command {
    return {
      label,
      apply(model) {
        const next = clone(model);
        const site = ensureSite(next);
        const geo = ensureGeotech(site);
        geo.paramSets = geo.paramSets.filter(x => x.id !== id);
        next.site = site;
        return { model: next, changes: { ...emptyChanges(), siteChanged: true } };
      },
    };
  },

  composite(a: Command[] | string, b?: string | Command[]): Command {
    const cmds = Array.isArray(a) ? [...a] : Array.isArray(b) ? [...b] : [];
    const label = typeof a === 'string' ? a : typeof b === 'string' ? b : 'Composite command';
    return {
      label,
      apply(model) {
        let cur = model;
        let changes = emptyChanges();
        for (const c of cmds) {
          const res = c.apply(cur);
          cur = res.model;
          changes = mergeChanges(changes, res.changes);
        }
        return { model: cur, changes };
      },
    };
  },
};

export function createBIMStore(initial: BIMModel = emptyModel()): BIMStoreAPI {
  let model = clone(initial);
  let version = 1;
  let selection: Id[] = [];
  const undoStack: Array<{ label: string; before: BIMModel; after: BIMModel; changes: ChangeSet }> = [];
  const redoStack: Array<{ label: string; before: BIMModel; after: BIMModel; changes: ChangeSet }> = [];
  const listeners = new Set<(changes: ChangeSet, source?: string) => void>();

  const emit = (changes: ChangeSet, source?: string) => {
    for (const fn of [...listeners]) fn(changes, source);
  };

  return {
    getModel: () => model,
    setModel(next, source) {
      model = clone(next);
      version += 1;
      undoStack.length = 0;
      redoStack.length = 0;
      emit(emptyChanges(), source);
    },
    getVersion: () => version,
    getElement: id => model.elements.find(e => e.id === id),
    getSelection: () => [...selection],
    setSelection(ids) {
      selection = [...new Set(ids)];
      emit(emptyChanges(), 'selection');
    },
    execute(cmd) {
      const before = model;
      const { model: after, changes } = cmd.apply(before);
      model = after;
      version += 1;
      undoStack.push({ label: cmd.label, before, after, changes });
      redoStack.length = 0;
      emit(changes, 'command');
    },
    transaction(label, fn) {
      const before = model;
      let cur = before;
      let changes = emptyChanges();
      fn({
        execute(cmd) {
          const res = cmd.apply(cur);
          cur = res.model;
          changes = mergeChanges(changes, res.changes);
        },
      });
      model = cur;
      version += 1;
      undoStack.push({ label, before, after: cur, changes });
      redoStack.length = 0;
      emit(changes, 'transaction');
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return false;
      model = entry.before;
      version += 1;
      redoStack.push(entry);
      emit(
        {
          added: [...entry.changes.removed],
          updated: [...entry.changes.updated],
          removed: [...entry.changes.added],
          storeysChanged: entry.changes.storeysChanged,
          metaChanged: entry.changes.metaChanged,
          gridsChanged: entry.changes.gridsChanged,
          siteChanged: entry.changes.siteChanged,
        },
        'undo',
      );
      return true;
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return false;
      model = entry.after;
      version += 1;
      undoStack.push(entry);
      emit(entry.changes, 'redo');
      return true;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    historyLabels: () => ({
      undo: undoStack.map(u => u.label),
      redo: redoStack.map(r => r.label),
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
