// Shapes returned by POST /api/bim/full-boq (see Backend/bim/boq/models.py).

export interface BoqItem {
  ref: string; // e.g. "D003"
  section: string; // CSMM letter
  rate_key: string;
  description: string;
  unit: string;
  quantity: number;
  rate_KES: number;
  amount_KES: number;
  storey: string;
  entity_ids: string[];
}

export interface BoqSection {
  code: string;
  title: string;
  sheet_name: string;
  items: BoqItem[];
  total_KES: number;
}

export interface BoqWarning {
  entity_id: string | null;
  message: string;
}

export interface BoqProject {
  id: string;
  name: string;
  client?: string | null;
  location?: string | null;
  qs_firm?: string | null;
  nca_reg_no?: string | null;
}

export interface Boq {
  project: BoqProject;
  generated_at: string;
  currency: string;
  rate_table: { version: string; currency: string; market: string; effective_year: number; basis: string };
  preliminaries_pct: number;
  storeys: string[];
  applied_storeys: string[];
  applied_sections: string[];
  sections: BoqSection[];
  grand_total_KES: number;
  entity_count: number;
  measured_entity_count: number;
  warnings: BoqWarning[];
}

export const PRELIMS_KEY = "preliminaries_general";
