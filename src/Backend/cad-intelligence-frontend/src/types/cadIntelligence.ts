// src/types/cadIntelligence.ts
export enum JobStatus {
  QUEUED = 'queued',
  PROCESSING = 'processing',
  COMPLETE = 'complete',
  FAILED = 'failed',
}

export enum SheetType {
  ARCHITECTURAL = 'architectural',
  STRUCTURAL = 'structural',
  ELECTRICAL = 'electrical',
  PLUMBING = 'plumbing',
  MECHANICAL = 'mechanical',
  FIRE = 'fire',
  CIVIL = 'civil',
  UNKNOWN = 'unknown',
}

export enum RoomType {
  BEDROOM = 'bedroom',
  LIVING = 'living',
  KITCHEN = 'kitchen',
  BATHROOM = 'bathroom',
  TOILET = 'toilet',
  CORRIDOR = 'corridor',
  STAIRWELL = 'stairwell',
  OFFICE = 'office',
  UNKNOWN = 'unknown',
}

export enum MEPDiscipline {
  ELECTRICAL = 'electrical',
  PLUMBING = 'plumbing',
  MECHANICAL = 'mechanical',
  FIRE = 'fire',
}

export interface UploadResponse {
  job_id: string;
  status: JobStatus;
  file_count: number;
}

export interface StatusResponse {
  job_id: string;
  status: JobStatus;
  progress: number;
  current_step: string;
  error: string | null;
}

export interface SheetSummary {
  sheet_id: string;
  filename: string;
  sheet_type: SheetType;
  confidence: number;
  storey_label: string | null;
}

export interface SheetsResponse {
  job_id: string;
  sheets: SheetSummary[];
}

export interface RoomSummary {
  room_id: string;
  label: string;
  room_type: RoomType;
  area_m2: number;
  aperture_count: number;
  storey_id: string;
  storey_label: string;
}

export interface RoomsResponse {
  job_id: string;
  rooms: RoomSummary[];
}

export interface MEPSummary {
  discipline: MEPDiscipline;
  element_count: number;
}

export interface MEPResponse {
  job_id: string;
  disciplines: MEPSummary[];
}

export interface BOQItem {
  item_id: string;
  nrm2_code: string;
  description: string;
  unit: string;
  quantity: number;
  rate_kes: number | null;
  amount_kes: number | null;
}

export interface BOQResponse {
  job_id: string;
  items: BOQItem[];
}

export interface StructuralResponse {
  job_id: string;
  member_count: number;
  node_count: number;
  warnings: string[];
}

export interface CrossSheetLink {
  source_sheet_id: string;
  target_sheet_id: string;
  link_type: string;
  confidence: number;
}

export interface FundiPulseResult {
  job_id: string;
  sheets: SheetSummary[];
  rooms: RoomSummary[];
  mep: MEPResponse;
  boq: BOQItem[];
  structural: StructuralResponse;
  links: CrossSheetLink[];
}
