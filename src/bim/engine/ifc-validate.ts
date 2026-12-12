export interface StepEnt { t: string; s: number; e: number }
export interface StepParse { ents: Map<number, StepEnt>; dups: number[]; refs: number[]; errors: string[]; header: string[] }
const ws = (c: number): boolean => c === 32 || c === 10 || c === 13 || c === 9;
const idc = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;

export function parseStep(t: string): StepParse {
  const ents = new Map<number, StepEnt>(), dups: number[] = [], refs: number[] = [], errors: string[] = [], header: string[] = [];
  const n = t.length;
  let q = false, d = 0, st = 0, first = true, def = -1;
  const end = (i: number): void => {
    let p = st;
    while (p < i && ws(t.charCodeAt(p))) p++;
    if (p >= i) return;
    if (t.charCodeAt(p) !== 35) { header.push(t.slice(p, i)); return; }
    let j = p + 1, v = 0;
    while (j < i) { const x = t.charCodeAt(j) - 48; if (x < 0 || x > 9) break; v = v * 10 + x; j++; }
    while (j < i && t.charCodeAt(j) !== 61) j++;
    j++;
    while (j < i && ws(t.charCodeAt(j))) j++;
    const a = j;
    while (j < i && idc(t.charCodeAt(j))) j++;
    const ty = t.slice(a, j).toUpperCase();
    while (j < i && ws(t.charCodeAt(j))) j++;
    let e = i;
    while (e > j && ws(t.charCodeAt(e - 1))) e--;
    if (t.charCodeAt(j) !== 40 || t.charCodeAt(e - 1) !== 41 || !ty) { errors.push(`#${v}: malformed statement`); return; }
    if (ents.has(v)) dups.push(v); else ents.set(v, { t: ty, s: j + 1, e: e - 1 });
  };
  for (let i = 0; i < n; i++) {
    const c = t.charCodeAt(i);
    if (c === 39) { q = !q; first = false; continue; }
    if (q || ws(c)) continue;
    if (c === 35) {
      let j = i + 1, v = 0;
      while (j < n) { const x = t.charCodeAt(j) - 48; if (x < 0 || x > 9) break; v = v * 10 + x; j++; }
      if (j === i + 1) errors.push(`stray # at ${i}`); else if (first) def = v; else refs.push(def, v);
      first = false; i = j - 1; continue;
    }
    if (c === 40) d++;
    else if (c === 41) { if (--d < 0) { errors.push(`unbalanced ')' at ${i}`); d = 0; } }
    else if (c === 59) {
      if (d > 0) { errors.push(`unbalanced '(' before ';' at ${i}`); d = 0; }
      end(i); st = i + 1; first = true; def = -1; continue;
    }
    first = false;
  }
  if (q) errors.push('unterminated string');
  if (d > 0) errors.push('unbalanced parentheses at end of file');
  let p = st;
  while (p < n && ws(t.charCodeAt(p))) p++;
  if (p < n) errors.push('missing ; terminator at end of file');
  return { ents, dups, refs, errors, header };
}

export function stepArgs(t: string, s: number, e: number, max = 1e9): string[] {
  const out: string[] = [];
  let d = 0, q = false, a = s;
  for (let i = s; i < e; i++) {
    const c = t.charCodeAt(i);
    if (c === 39) q = !q;
    else if (q) continue;
    else if (c === 40) d++;
    else if (c === 41) d--;
    else if (c === 44 && d === 0) { out.push(t.slice(a, i).trim()); a = i + 1; if (out.length >= max) return out; }
  }
  out.push(t.slice(a, e).trim());
  return out;
}

const IFC4_ONLY = new Set(['IFCTRIANGULATEDFACESET', 'IFCCARTESIANPOINTLIST3D', 'IFCPIPESEGMENT', 'IFCDUCTSEGMENT', 'IFCCABLECARRIERSEGMENT', 'IFCCABLESEGMENT', 'IFCSANITARYTERMINAL', 'IFCLIGHTFIXTURE', 'IFCOUTLET', 'IFCSWITCHINGDEVICE', 'IFCAIRTERMINAL', 'IFCFIRESUPPRESSIONTERMINAL', 'IFCELECTRICDISTRIBUTIONBOARD']);
const REQ_HDR = ['ISO-10303-21', 'HEADER', 'FILE_DESCRIPTION', 'FILE_NAME', 'FILE_SCHEMA', 'DATA', 'ENDSEC', 'END-ISO-10303-21'];
const REQ_ENT: [string, number][] = [['IFCPROJECT', 1], ['IFCSITE', 1], ['IFCBUILDING', 1], ['IFCBUILDINGSTOREY', 1], ['IFCRELAGGREGATES', 1], ['IFCGEOMETRICREPRESENTATIONCONTEXT', 1]];
const qs = (s: string | undefined): boolean => !!s && s.charCodeAt(0) === 39;
const nq = (s: string | undefined): boolean => s === '$' || qs(s);

export function validateIfc(text: string): { ok: boolean; errors: string[]; counts: Record<string, number> } {
  const p = parseStep(text), errors: string[] = [...p.errors], counts: Record<string, number> = {}, seen = new Map<string, number>(), guids = new Set<string>();
  const add = (k: string, m: string): void => { const c = (seen.get(k) ?? 0) + 1; seen.set(k, c); if (c <= 10) errors.push(m); };
  const hk = new Set(p.header.map(h => (/^[A-Za-z0-9_-]+/.exec(h)?.[0] ?? '').toUpperCase()));
  for (const k of REQ_HDR) if (!hk.has(k)) errors.push(`missing header section ${k}`);
  if (p.header.filter(h => h.trim().toUpperCase() === 'ENDSEC').length < 2) errors.push('expected two ENDSEC statements');
  const sc = p.header.find(h => /^FILE_SCHEMA/i.test(h)) ?? '', s23 = /IFC2X3/i.test(sc);
  if (!s23 && !/IFC4/i.test(sc)) errors.push('unknown or missing FILE_SCHEMA');
  for (const id of p.dups) add('dup', `duplicate id #${id}`);
  for (let i = 0; i + 1 < p.refs.length; i += 2) if (!p.ents.has(p.refs[i + 1])) add('ref', `#${p.refs[i]} references undefined #${p.refs[i + 1]}`);
  for (const [id, en] of p.ents) {
    counts[en.t] = (counts[en.t] ?? 0) + 1;
    if (s23 && IFC4_ONLY.has(en.t)) add('schema', `#${id} ${en.t} is not valid in IFC2X3`);
    if (!s23 && en.t === 'IFCELECTRICDISTRIBUTIONPOINT') add('schema', `#${id} ${en.t} is not valid in IFC4`);
    const rel = en.t.startsWith('IFCREL'), a = stepArgs(text, en.s, en.e, rel ? 6 : 4);
    if (rel && !en.t.startsWith('IFCRELSPACEBOUNDARY') && (a.length < 6 || !a[4].includes('#') || !a[5].includes('#'))) add('rel', `#${id} ${en.t} is missing a relation end`);
    if (qs(a[0]) && a.length >= 4 && (a[1] === '$' || a[1][0] === '#') && nq(a[2]) && nq(a[3])) {
      const g = a[0].slice(1, -1);
      if (!/^[0-9A-Za-z_$]{22}$/.test(g)) add('guid', `#${id} ${en.t} has invalid GlobalId`);
      else if (guids.has(g)) add('guid', `#${id} ${en.t} duplicates GlobalId ${g}`);
      else guids.add(g);
      if (s23 && a[1] === '$') add('oh', `#${id} ${en.t} lacks OwnerHistory (IFC2X3)`);
    }
  }
  for (const [k, min] of REQ_ENT) if ((counts[k] ?? 0) < min) errors.push(`missing required entity ${k}`);
  if ((counts.IFCPROJECT ?? 0) > 1) errors.push('more than one IFCPROJECT');
  if (s23 && !counts.IFCOWNERHISTORY) errors.push('IFC2X3 requires IFCOWNERHISTORY');
  for (const [k, c] of seen) if (c > 10) errors.push(`... ${c - 10} more ${k} errors`);
  return { ok: errors.length === 0, errors, counts };
}
