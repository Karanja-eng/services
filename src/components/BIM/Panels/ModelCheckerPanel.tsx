import { useEffect, useRef, useState } from 'react';
import { exportModelCheckReport } from './exportModelCheckReport';
import { checkModel, type CheckModelResponse, type CheckType, type ClashResult } from './modelCheckerApi';

export interface ModelCheckerPanelProps {
  projectId: string;
  /** Wire to the BIM canvas: frame the box and highlight the entities. */
  onZoomToClash: (clash: ClashResult) => void;
  /** Override to use an authenticated API client. */
  runCheck?: typeof checkModel;
}

const GROUPS: Array<[CheckType, string]> = [
  ['HARD', 'Hard clashes'],
  ['MEP', 'MEP clashes'],
  ['SOFT', 'Clearance clashes'],
  ['DUPLICATE', 'Duplicates'],
  ['STRUCTURAL', 'Structural (BS8110)'],
  ['BUILDING_CODE', 'Building code'],
];

export function scoreBand(score: number): 'green' | 'amber' | 'red' {
  if (score >= 85) return 'green';
  return score >= 60 ? 'amber' : 'red';
}

const BADGE = { green: '#1b7f3b', amber: '#9a6700', red: '#b42318' } as const;

export default function ModelCheckerPanel(props: ModelCheckerPanelProps) {
  // Remount per project so results from one project are never shown for another.
  return <Panel key={props.projectId} {...props} />;
}

function Panel({ projectId, onZoomToClash, runCheck = checkModel }: ModelCheckerPanelProps) {
  const [result, setResult] = useState<CheckModelResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const run = async () => {
    const current = new AbortController();
    controller.current = current;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const response = await runCheck(projectId, current.signal);
      if (!current.signal.aborted) setResult(response);
    } catch (cause) {
      if (!current.signal.aborted) setError(cause instanceof Error ? cause.message : 'Model check failed');
    } finally {
      if (!current.signal.aborted) setRunning(false);
    }
  };

  const findings = result ? [...result.errors, ...result.warnings] : [];

  return (
    <section aria-label="Model checker" style={{ padding: 12, overflowY: 'auto', height: '100%' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" onClick={run} disabled={running}>
          {running ? 'Checking…' : 'Run Check'}
        </button>
        <button type="button" disabled={!result} onClick={() => result && exportModelCheckReport(projectId, result)}>
          Export report
        </button>
      </div>

      {error && <p role="alert">{error}</p>}

      {result && (
        <>
          <p>
            <span
              data-testid="score-badge"
              data-band={scoreBand(result.compliance_score)}
              style={{
                background: BADGE[scoreBand(result.compliance_score)],
                color: '#fff',
                borderRadius: 12,
                padding: '2px 10px',
                marginRight: 8,
                fontWeight: 600,
              }}
            >
              {result.compliance_score}%
            </span>
            {result.summary}
          </p>

          {result.not_checked.length > 0 && (
            <details>
              <summary>{result.not_checked.length} item(s) not checked</summary>
              <ul>
                {result.not_checked.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </details>
          )}

          {findings.length === 0 && <p>No findings in the rules that were checked.</p>}

          {GROUPS.map(([type, title]) => {
            const rows = findings.filter((finding) => finding.type === type);
            if (rows.length === 0) return null;
            return (
              <div key={type}>
                <h3>
                  {title} ({rows.length})
                </h3>
                <ul style={{ listStyle: 'none', padding: 0 }}>
                  {rows.map((finding) => (
                    <li key={finding.clash_id}>
                      <button
                        type="button"
                        disabled={!finding.bbox}
                        aria-pressed={selected === finding.clash_id}
                        onClick={() => {
                          setSelected(finding.clash_id);
                          onZoomToClash(finding);
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: 8,
                          marginBottom: 4,
                          borderLeft: `4px solid ${finding.severity === 'error' ? BADGE.red : BADGE.amber}`,
                          fontWeight: selected === finding.clash_id ? 600 : 400,
                        }}
                      >
                        <strong>{finding.severity === 'error' ? 'Error' : 'Warning'}:</strong> {finding.message}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
