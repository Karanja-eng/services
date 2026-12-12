// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BIMAssistant from '../BIMAssistant';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

const mockFetch = (response: () => Response) => {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => response());
  vi.stubGlobal('fetch', fn);
  return fn;
};

const openPanel = () => {
  render(<BIMAssistant projectId="p1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Ask Fundi' }));
};

const ask = (question: string) => {
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.__BIMCanvas;
  delete window.SpeechRecognition;
});

describe('BIMAssistant', () => {
  it('shows the Ask Fundi tab when closed', () => {
    render(<BIMAssistant projectId="p1" />);
    expect(screen.getByRole('button', { name: 'Ask Fundi' })).toBeTruthy();
    expect(screen.getByTestId('bim-assistant').style.height).toBe('40px');
  });

  it('opens to 280px', () => {
    openPanel();
    expect(screen.getByTestId('bim-assistant').style.height).toBe('280px');
  });

  it('sets the input and posts when a chip is clicked', () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Total cost?' }));
    expect((screen.getByLabelText('Question') as HTMLInputElement).value).toBe('Total cost?');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toEqual({ project_id: 'p1', question: 'Total cost?' });
  });

  it('renders a data card', async () => {
    mockFetch(() => json({ answer_type: 'data_card', payload: { label: 'Total Concrete', value: '17.30m³' } }));
    openPanel();
    ask('total concrete');
    expect(await screen.findByText('Total Concrete')).toBeTruthy();
    expect(screen.getByText('17.30m³')).toBeTruthy();
  });

  it('labels AI narrative answers', async () => {
    mockFetch(() => json({ answer_type: 'ai_narrative', payload: { text: 'A statement.' } }));
    openPanel();
    ask('write a design statement');
    expect((await screen.findByTestId('ai-card')).textContent).toContain('⚠️ AI-generated');
  });

  it('calls the canvas highlight with the ids', async () => {
    const highlight = vi.fn();
    window.__BIMCanvas = { highlight };
    mockFetch(() => json({
      answer_type: 'highlight',
      payload: { element_type: 'column', storey: 'GF', count: 2 },
      highlight_ids: ['a', 'b'],
    }));
    openPanel();
    ask('show columns GF');
    await waitFor(() => expect(highlight).toHaveBeenCalledWith(['a', 'b']));
  });

  it('constructs SpeechRecognition on mic click', () => {
    const constructed = vi.fn();
    window.SpeechRecognition = class {
      lang = '';
      onresult = null;
      onerror = null;
      onend = null;
      constructor() { constructed(); }
      start() {}
      abort() {}
    };
    openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
    expect(constructed).toHaveBeenCalledTimes(1);
  });

  it('appends streamed chunks split across reads', async () => {
    const raw = 'data: {"type":"chunk","text":"Hello "}\n\ndata: {"type":"chunk","text":"world"}\n\ndata: {"type":"done"}\n\n';
    mockFetch(() => new Response(
      new ReadableStream({
        start(controller) {
          const bytes = new TextEncoder().encode(raw);
          for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
          controller.close();
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    ));
    openPanel();
    ask('write a design statement');
    expect(await screen.findByText('Hello world')).toBeTruthy();
  });
});
