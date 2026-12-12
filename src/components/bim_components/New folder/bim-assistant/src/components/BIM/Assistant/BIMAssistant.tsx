import React, { useCallback, useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    __BIMCanvas?: { highlight: (ids: string[]) => void };
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

interface SpeechRecognitionLike {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}

type Row = Record<string, string | number | null>;

interface AssistantResponse {
  answer_type: 'data_card' | 'compliance_card' | 'table' | 'highlight' | 'ai_narrative';
  payload: any;
  highlight_ids?: string[] | null;
}

type Message =
  | { id: number; role: 'user' | 'error'; text: string }
  | { id: number; role: 'assistant'; response: AssistantResponse };

export interface BIMAssistantProps {
  projectId: string;
  contextViewId?: string;
  apiBaseUrl?: string;
  headers?: Record<string, string>;
}

const MAX_MESSAGES = 20;
const SUGGESTIONS = ['Total cost?', 'Check compliance', 'Show columns GF', 'Total concrete?', 'Rooms on GF?'];
const NO_VOICE = 'Voice not supported on this browser';

const box: React.CSSProperties = { border: '1px solid #d0d5dd', borderRadius: 8, padding: 8, background: '#fff' };
const badge: React.CSSProperties = { borderRadius: 12, padding: '2px 8px', background: '#fde68a', fontWeight: 600 };

function SimpleTable({ rows, columns }: { rows: Row[]; columns: [string, string][] }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
      <thead>
        <tr>{columns.map(([key, title]) => <th key={key}>{title}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>{columns.map(([key]) => <td key={key}>{row[key] ?? '—'}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

function DataCard({ payload }: { payload: any }) {
  const rows: Row[] = payload.breakdown ?? payload.sections ?? [];
  return (
    <div style={box} data-testid="data-card">
      <div>{payload.label}</div>
      <strong style={{ fontSize: 18 }}>{payload.value}</strong>
      {payload.bar && (
        <div>{payload.count} bars · {payload.length_m} m · {payload.weight_kg} kg</div>
      )}
      {rows.length > 0 && <SimpleTable rows={rows} columns={Object.keys(rows[0]).map(k => [k, k.replace(/_/g, ' ')])} />}
      {payload.note && <div role="note">{payload.note}</div>}
    </div>
  );
}

function ComplianceCard({ payload }: { payload: any }) {
  return (
    <div style={box} data-testid="compliance-card">
      <span style={badge}>Score {payload.score}</span>
      <div>{payload.errors} errors · {payload.warnings} warnings</div>
      <div>{payload.summary}</div>
    </div>
  );
}

function TableCard({ payload }: { payload: any }) {
  return (
    <div style={box} data-testid="table-card">
      <div>Rooms{payload.storey ? ` on ${payload.storey}` : ''}</div>
      {payload.rooms.length === 0 ? (
        <div>No rooms found.</div>
      ) : (
        <SimpleTable rows={payload.rooms} columns={[['name', 'Room'], ['area_m2', 'Area (m²)'], ['finish_type', 'Finish']]} />
      )}
    </div>
  );
}

function HighlightCard({ payload }: { payload: any }) {
  const plural = payload.count === 1 ? payload.element_type : `${payload.element_type}s`;
  return (
    <div style={box} data-testid="highlight-card">
      Showing {payload.count} {plural}{payload.storey ? ` on ${payload.storey}` : ''}{' '}
      <span style={badge}>{payload.count}</span>
    </div>
  );
}

function AICard({ payload }: { payload: any }) {
  return (
    <div style={box} data-testid="ai-card">
      <div style={{ color: '#92400e', fontWeight: 600 }}>⚠️ AI-generated — verify independently</div>
      <div style={{ whiteSpace: 'pre-wrap' }}>{payload.text}</div>
    </div>
  );
}

const CARDS = {
  data_card: DataCard,
  compliance_card: ComplianceCard,
  table: TableCard,
  highlight: HighlightCard,
  ai_narrative: AICard,
};

function MessageList({ messages, thinking }: { messages: Message[]; thinking: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages, thinking]);

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }} aria-live="polite">
      {messages.map(message => {
        if (message.role === 'assistant') {
          const Card = CARDS[message.response.answer_type];
          return Card ? <Card key={message.id} payload={message.response.payload} /> : null;
        }
        return (
          <div
            key={message.id}
            role={message.role === 'error' ? 'alert' : undefined}
            style={message.role === 'user' ? { ...box, alignSelf: 'flex-end', background: '#eff6ff' } : { ...box, color: '#b91c1c' }}
          >
            {message.text}
          </div>
        );
      })}
      {thinking && (
        <div role="status">
          <style>{'@keyframes fundi-dot{0%,100%{opacity:.2}50%{opacity:1}}'}</style>
          Fundi is thinking
          {[0, 1, 2].map(i => (
            <span key={i} style={{ animation: `fundi-dot 1s ${i * 0.2}s infinite` }}>.</span>
          ))}
        </div>
      )}
      <div ref={end} />
    </div>
  );
}

function AssistantInput(props: {
  value: string;
  busy: boolean;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
}) {
  const { value, busy, onChange, onSubmit } = props;
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  // Speech results arrive later, so call the latest submit handler.
  const submit = useRef(onSubmit);
  submit.current = onSubmit;

  useEffect(() => () => recognition.current?.abort(), []);

  const supported = 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window;
  const mobile = /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent);

  const startVoice = () => {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError(NO_VOICE);
      return;
    }
    setVoiceError('');
    const instance = new Recognition();
    instance.lang = 'en-KE';
    instance.onresult = event => {
      const transcript = event.results[0][0].transcript;
      onChange(transcript);
      submit.current(transcript);
    };
    instance.onerror = () => setVoiceError('Voice input failed. Check microphone permission.');
    instance.onend = () => setListening(false);
    recognition.current = instance;
    try {
      instance.start();
      setListening(true);
    } catch {
      setVoiceError('Voice input failed. Check microphone permission.');
    }
  };

  return (
    <form
      style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: 8 }}
      onSubmit={event => {
        event.preventDefault();
        onSubmit(value);
      }}
    >
      <input
        aria-label="Question"
        style={{ flex: 1, minWidth: 0 }}
        value={value}
        maxLength={2000}
        placeholder="Ask about this model"
        onChange={event => onChange(event.target.value)}
      />
      {(supported || !mobile) && (
        <button type="button" aria-label="Voice input" aria-pressed={listening} disabled={listening || busy} onClick={startVoice}>
          {listening ? '●' : '🎤'}
        </button>
      )}
      <button type="submit" disabled={busy || !value.trim()}>Send</button>
      {voiceError && <small style={{ width: '100%' }}>{voiceError}</small>}
    </form>
  );
}

async function readStream(body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';
    for (const raw of events) {
      if (!raw.startsWith('data:')) continue;
      const event = JSON.parse(raw.slice(5));
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'done') return;
      text += event.text;
      onText(text);
    }
  }
  throw new Error('The answer was interrupted. Try again.');
}

export default function BIMAssistant({ projectId, contextViewId, apiBaseUrl = '', headers }: BIMAssistantProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);
  const active = useRef<AbortController | null>(null);

  // A new project starts a new session; an in-flight answer is discarded.
  useEffect(() => {
    setMessages([]);
    setBusy(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [projectId]);

  const upsert = useCallback((message: Message) => {
    setMessages(list => {
      const found = list.some(m => m.id === message.id);
      const next = found ? list.map(m => (m.id === message.id ? message : m)) : [...list, message];
      return next.slice(-MAX_MESSAGES);
    });
  }, []);

  const send = async (raw: string) => {
    const question = raw.trim();
    if (!question || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    upsert({ id: ++nextId.current, role: 'user', text: question });
    const answerId = ++nextId.current;
    const show = (response: AssistantResponse) => {
      if (!controller.signal.aborted) upsert({ id: answerId, role: 'assistant', response });
    };

    try {
      // The server decides the intent: it streams narrative answers and returns JSON otherwise.
      const res = await fetch(`${apiBaseUrl}/api/bim/assistant`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
        body: JSON.stringify({ project_id: projectId, question, context_view_id: contextViewId }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Request failed (${res.status}). Try again.`);
      if (res.headers.get('content-type')?.includes('text/event-stream') && res.body) {
        await readStream(res.body, text => show({ answer_type: 'ai_narrative', payload: { text } }));
      } else {
        const response: AssistantResponse = await res.json();
        if (controller.signal.aborted) return;
        show(response);
        if (response.answer_type === 'highlight') {
          window.__BIMCanvas?.highlight(response.highlight_ids ?? []);
        }
      }
      // Cleared only on success, so a failed question can be resent.
      if (!controller.signal.aborted) setInput(current => (current.trim() === question ? '' : current));
    } catch (error) {
      if (!controller.signal.aborted) {
        upsert({ id: ++nextId.current, role: 'error', text: error instanceof Error ? error.message : 'Request failed.' });
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  const frame: React.CSSProperties = {
    position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 20,
    background: '#f8fafc', borderTop: '1px solid #d0d5dd', color: '#111827', fontSize: 13,
  };

  if (!open) {
    return (
      <div style={{ ...frame, height: 40 }} data-testid="bim-assistant">
        <button type="button" style={{ width: '100%', height: '100%' }} aria-expanded={false} onClick={() => setOpen(true)}>
          Ask Fundi
        </button>
      </div>
    );
  }

  return (
    <div style={{ ...frame, height: 280, display: 'flex', flexDirection: 'column' }} data-testid="bim-assistant">
      <button type="button" aria-expanded onClick={() => setOpen(false)}>Ask Fundi ▾</button>
      {messages.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start', gap: 6, padding: 8 }}>
          {SUGGESTIONS.map(chip => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                setInput(chip);
                void send(chip);
              }}
            >
              {chip}
            </button>
          ))}
        </div>
      ) : (
        <MessageList messages={messages} thinking={busy} />
      )}
      <AssistantInput value={input} busy={busy} onChange={setInput} onSubmit={value => void send(value)} />
    </div>
  );
}
