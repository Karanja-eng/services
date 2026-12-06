/**
 * Phase 13 — Spacious, Responsive Engineering Chat Composer.
 *
 * Two-row layout prevents action buttons from squeezing the message input:
 *   Row 1: Full-width auto-expanding textarea (Enter sends, Shift+Enter newline)
 *   Row 2: Attachment previews + attach, mode toggle, expand, and Send controls
 */
import React, { useEffect, useRef, useState } from 'react';
import { ACCEPTED_FILES } from '../../utils/uploadConfig';
import {
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Send,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { AGENT_MODES } from '../../agent/modelAdapter';

export default function AgentComposer({
  input,
  setInput,
  onSend,
  attachments = [],
  setAttachments,
  isSending = false,
  error = null,
  agentMode = AGENT_MODES.DEVELOPMENT,
  onAgentModeChange,
  placeholder = 'Describe an engineering task (e.g. "Design a reinforced concrete beam 300mm wide, 600mm deep, with a 6m span")…',
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(52, Math.min(el.scrollHeight, 180))}px`;
  }, [input]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isSending && (input.trim() || attachments.length > 0)) {
        onSend();
      }
    }
  };

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const mapped = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      type: file.type,
      size: file.size,
      url: URL.createObjectURL(file),
      file,
    }));
    setAttachments?.((prev) => [...prev, ...mapped]);
    e.target.value = '';
  };

  const removeAttachment = (id) => {
    setAttachments?.((prev) => prev.filter((a) => a.id !== id));
  };

  return (
    <>
      <div className="w-full rounded-2xl border border-gray-200 bg-white shadow-sm focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20 dark:border-[#1E305C] dark:bg-[#0B132B]">
        {/* Attachments strip */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-b border-gray-100 px-3 py-2 dark:border-[#1E305C]">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800 dark:bg-blue-900/30 dark:text-blue-200"
              >
                <Paperclip size={11} />
                <span className="max-w-[140px] truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  className="rounded p-0.5 hover:bg-blue-200/60 dark:hover:bg-blue-800"
                  aria-label={`Remove ${att.name}`}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Row 1: Full-width typing area */}
        <div className="px-3 pt-2.5 pb-1">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Engineering prompt"
            rows={2}
            className="w-full resize-none border-0 bg-transparent p-0 text-sm leading-relaxed text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-0 dark:text-white dark:placeholder-slate-400"
            style={{ minHeight: '52px', maxHeight: '180px' }}
          />
        </div>

        {/* Row 2: Dedicated action bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-2.5 py-1.5 dark:border-[#1E305C]">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Attach DXF, PDF, image, or schedule"
            >
              <Paperclip size={14} />
              <span className="hidden sm:inline">Attach</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_FILES.all}
              multiple
              onChange={handleFileChange}
              className="hidden"
            />

            {onAgentModeChange && (
              <button
                type="button"
                onClick={() =>
                  onAgentModeChange(
                    agentMode === AGENT_MODES.DEVELOPMENT
                      ? AGENT_MODES.REAL_MODEL
                      : AGENT_MODES.DEVELOPMENT
                  )
                }
                className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition ${
                  agentMode === AGENT_MODES.DEVELOPMENT
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                    : 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                }`}
                title="Switch between deterministic Development Agent and trained Fundi AI Model"
              >
                {agentMode === AGENT_MODES.DEVELOPMENT ? <Wrench size={12} /> : <Sparkles size={12} />}
                <span>{agentMode === AGENT_MODES.DEVELOPMENT ? 'Dev Agent' : 'AI Model'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-slate-400 dark:hover:bg-slate-800"
              title="Expand editor"
              aria-label="Expand composer"
            >
              <Maximize2 size={14} />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {error && <span className="text-[11px] text-red-600 dark:text-red-400">{error}</span>}
            <button
              type="button"
              disabled={isSending || (!input.trim() && attachments.length === 0)}
              onClick={onSend}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              <span>{isSending ? 'Running…' : 'Send'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Expanded fullscreen composer modal */}
      {isExpanded && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-3 backdrop-blur-sm">
          <div className="flex h-[85dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-[#1E305C] dark:bg-[#0B132B]">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 dark:border-[#1E305C]">
              <span className="text-sm font-semibold text-gray-900 dark:text-white">Detailed Engineering Prompt</span>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800"
                aria-label="Collapse composer"
              >
                <Minimize2 size={18} />
              </button>
            </div>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="flex-1 resize-none border-0 bg-transparent p-4 text-sm leading-relaxed text-gray-900 focus:outline-none dark:text-white"
              placeholder={placeholder}
              autoFocus
            />
            <div className="flex justify-end gap-2 border-t border-gray-200 px-4 py-3 dark:border-[#1E305C]">
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 dark:border-slate-600 dark:text-slate-200"
              >
                Done
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsExpanded(false);
                  onSend();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Send size={13} /> Send
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
