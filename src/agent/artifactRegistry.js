/**
 * Phase 13 — Shared Artifact Lifecycle & Persistence Registry.
 *
 * Manages generated engineering artifacts (CAD drawings, BOQs, takeoffs,
 * structural analyses, engineering forms, and documents) with revision history,
 * stale detection, and localStorage persistence.
 */

const STORAGE_KEY = 'fundi_agent_artifacts_v1';

export const ARTIFACT_TYPES = {
  CAD: 'cad',
  BOQ: 'boq',
  TAKEOFF: 'takeoff',
  FORM: 'form',
  DOCUMENT: 'document',
  ANALYSIS: 'analysis',
};

export const WORKSPACE_BY_TYPE = {
  [ARTIFACT_TYPES.CAD]: 'mlightcad',
  [ARTIFACT_TYPES.BOQ]: 'boq_editor',
  [ARTIFACT_TYPES.TAKEOFF]: 'takeoff_workspace',
  [ARTIFACT_TYPES.FORM]: 'engineering_form',
  [ARTIFACT_TYPES.DOCUMENT]: 'document_workspace',
  [ARTIFACT_TYPES.ANALYSIS]: 'analysis_viewer',
};

export function loadArtifacts() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveArtifacts(artifacts) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(artifacts.slice(-100)));
  } catch {
    /* ignore storage quota errors */
  }
}

export function createArtifactRecord({
  id,
  projectId = 'fundi-default',
  conversationId = 'conv-default',
  type,
  title,
  sourceTool,
  data = {},
  sourceDataRef = null,
  fileRef = null,
  validationStatus = 'valid',
  dependencies = [],
}) {
  return {
    id: id || `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    projectId,
    conversationId,
    type,
    title: title || `${type.toUpperCase()} Artifact`,
    sourceTool,
    timestamp: new Date().toISOString(),
    revision: 1,
    data,
    revisions: [{ revision: 1, timestamp: new Date().toISOString(), data, fileRef }],
    sourceDataRef,
    fileRef,
    validationStatus,
    workspaceType: WORKSPACE_BY_TYPE[type] || 'document_workspace',
    dependencies,
    stale: false,
  };
}

export function reviseArtifactRecord(artifact, { data, fileRef = null, validationStatus = 'valid', note = '' }) {
  const nextRev = (artifact.revision || 1) + 1;
  const entry = { revision: nextRev, timestamp: new Date().toISOString(), data, fileRef, note };
  return {
    ...artifact,
    revision: nextRev,
    timestamp: entry.timestamp,
    data,
    fileRef: fileRef ?? artifact.fileRef,
    validationStatus,
    stale: false,
    revisions: [...(artifact.revisions || []), entry],
  };
}
