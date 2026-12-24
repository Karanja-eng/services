/**
 * Phase 13 — Unified Agentic Chat + Dynamic Artifact Workspace Shell.
 *
 * Desktop: Chat docks on the right while selected engineering output occupies
 *          the main work area.
 * Mobile:  Chat-first overlay and artifact workspace retain the existing flow.
 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  Layers,
  X,
} from 'lucide-react';
import { qsStore } from '../../qs/qsStore';
import EngineeringMessageRenderer from './EngineeringMessageRenderer';
import AgentComposer from './AgentComposer';
import ArtifactWorkspaceRenderer from './ArtifactWorkspaceRenderer';
import { useNavigationController } from '../../navigation/NavigationContext';

export default function AgentWorkspaceShell({
  open,
  onClose,
  messages = [],
  timeline = [],
  artifacts = [],
  activeArtifactId,
  onSelectArtifact,
  onUpdateArtifactData,
  onSubmitFormResult,
  input,
  setInput,
  onSend,
  attachments,
  setAttachments,
  isSending,
  error,
  agentMode,
  onAgentModeChange,
  isDark,
  dockedOnDesktop = false,
  renderArtifactInMain = false,
}) {
  const nav = useNavigationController();
  const [mobileShowWorkspace, setMobileShowWorkspace] = useState(false);
  useSyncExternalStore(qsStore.subscribe, qsStore.getVersion);
  const qsProposals = qsStore.getProposals();
  const canUndoQs = qsStore.getStore().log.length > 0;

  const activeArtifact = artifacts.find((a) => a.id === activeArtifactId) || artifacts[artifacts.length - 1] || null;

  // Auto-open workspace on mobile when a new artifact is activated
  useEffect(() => {
    if (activeArtifactId) {
      setMobileShowWorkspace(true);
    }
  }, [activeArtifactId]);

  // Phase 15: Back exits mobile workspace -> chat before closing the overlay
  useEffect(() => {
    if (!open || !mobileShowWorkspace || !nav?.registerArtifactExit) return undefined;
    return nav.registerArtifactExit(() => setMobileShowWorkspace(false));
  }, [open, mobileShowWorkspace, nav]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex h-[100dvh] flex-col bg-white dark:bg-black ${
        dockedOnDesktop
          ? 'md:static md:inset-auto md:z-auto md:h-auto md:w-[min(28rem,38vw)] md:min-w-[22rem] md:shrink-0 md:border-l md:border-gray-200 md:dark:border-[#1E305C]'
          : 'md:hidden'
      }`}
      role={dockedOnDesktop ? 'complementary' : 'dialog'}
      aria-modal={dockedOnDesktop ? undefined : 'true'}
      aria-label="Fundi Agentic Engineering Workspace"
    >
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 bg-white px-3 py-2 dark:border-[#1E305C] dark:bg-[#0B132B]">
        <div className="flex min-w-0 items-center gap-2">
          {mobileShowWorkspace && activeArtifact ? (
            <button
              type="button"
              onClick={() => setMobileShowWorkspace(false)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 md:hidden dark:bg-blue-900/30 dark:text-blue-300"
            >
              <ArrowLeft size={14} /> Chat
            </button>
          ) : (
            <div className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-white">Fundi Assistant</h2>
            <p className="truncate text-[10px] text-gray-500 dark:text-slate-400">
              {artifacts.length} artifact(s) · {agentMode === 'development' ? 'Deterministic Dev Agent' : 'Fundi AI Model'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800"
            aria-label="Close workspace"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Chat & Execution Timeline */}
        <section
          className={`flex min-h-0 flex-col border-r border-gray-200 dark:border-[#1E305C] ${
            mobileShowWorkspace && activeArtifact ? 'hidden md:flex' : 'flex'
          } ${
            activeArtifact && !renderArtifactInMain
              ? 'w-full md:w-[42%] lg:w-[38%]'
              : 'w-full'
          }`}
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4">
            <div className="mx-auto max-w-3xl space-y-4">
              {renderArtifactInMain && artifacts.length > 0 && (
                <section
                  aria-label="Workspace outputs"
                  className="rounded-xl border border-gray-200 bg-white p-2.5 dark:border-[#1E305C] dark:bg-[#0B132B]"
                >
                  <p className="mb-2 text-[10px] font-mono font-semibold uppercase tracking-widest text-gray-500 dark:text-slate-400">
                    Workspace outputs
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {artifacts.map((artifact) => (
                      <button
                        key={artifact.id}
                        type="button"
                        aria-pressed={artifact.id === activeArtifactId}
                        onClick={() => onSelectArtifact?.(artifact.id)}
                        className={`max-w-full truncate rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                          artifact.id === activeArtifactId
                            ? 'border-amber-500 bg-amber-500/10 text-blue-600 dark:text-blue-400'
                            : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-[#1E305C] dark:text-slate-300 dark:hover:bg-[#111C38]'
                        }`}
                      >
                        {artifact.title}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {messages.length === 0 && (
                <div className="mt-10 rounded-2xl border border-dashed border-gray-200 p-6 text-center text-xs text-gray-500 dark:border-[#1E305C]">
                  <p className="font-semibold text-gray-800 dark:text-slate-200">Start an engineering workflow</p>
                  <p className="mt-1">Try: &ldquo;Design a reinforced concrete beam 300mm wide, 600mm deep, with a 6m span.&rdquo;</p>
                </div>
              )}

              {messages.map((msg, idx) => (
                <div key={idx} className={`flex w-full ${msg.user ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs shadow-sm ${
                      msg.user
                        ? 'rounded-br-none bg-blue-600 text-white'
                        : 'rounded-bl-none border border-gray-200 bg-white text-gray-800 dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-slate-200'
                    }`}
                  >
                    <EngineeringMessageRenderer content={msg.text} isUser={msg.user} />
                  </div>
                </div>
              ))}

              {/* Tool Execution Timeline */}
              {timeline.length > 0 && (
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-[11px] dark:border-[#1E305C] dark:bg-[#0B132B]">
                  <p className="mb-1.5 font-semibold uppercase tracking-wider text-[10px] text-gray-500">
                    Agent Execution Timeline
                  </p>
                  <ul className="space-y-1">
                    {timeline.map((step) => (
                      <li key={step.id} className="flex items-center gap-1.5 text-gray-700 dark:text-slate-300">
                        <CheckCircle2 size={12} className="shrink-0 text-emerald-600" />
                        <span>{step.label}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Pending QS Proposals (Approve / Reject / Undo) */}
              {(qsProposals.length > 0 || canUndoQs) && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] dark:border-amber-500/30 dark:bg-[#0B132B]" data-testid="qs-proposals-panel">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-semibold uppercase tracking-wider text-[10px] text-amber-600 dark:text-amber-400">
                      QS Proposals ({qsProposals.length})
                    </span>
                    {canUndoQs && (
                      <button
                        type="button"
                        onClick={() => qsStore.undo()}
                        className="rounded border border-gray-300 px-2 py-0.5 text-[10px] font-medium text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:text-slate-300 dark:hover:bg-slate-800"
                        data-testid="qs-undo-btn"
                      >
                        Undo Last
                      </button>
                    )}
                  </div>
                  {qsProposals.map((p) => (
                    <div key={p.id} className="mt-1.5 rounded-lg border border-gray-200 bg-white p-2 dark:border-[#1E305C] dark:bg-[#070D1E]" data-testid={`qs-proposal-${p.id}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-semibold text-gray-800 dark:text-slate-200">
                          {p.id} · {p.commands.map((c) => c.type).join(', ')}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => qsStore.approveProposal(p.id)}
                            className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-700"
                            data-testid={`qs-approve-${p.id}`}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => qsStore.rejectProposal(p.id)}
                            className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700"
                            data-testid={`qs-reject-${p.id}`}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                      {p.diff?.quantities?.length > 0 && (
                        <div className="mt-1 text-[10px] text-gray-500 dark:text-slate-400">
                          {p.diff.quantities.map((q) => (
                            <div key={q.id}>
                              Qty: {q.before ?? 0} → {q.after ?? 0}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Pinned Spacious Composer */}
          <div className="shrink-0 border-t border-gray-200 bg-gray-50 p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] dark:border-[#1E305C] dark:bg-[#070D1E]">
            <AgentComposer
              input={input}
              setInput={setInput}
              onSend={onSend}
              attachments={attachments}
              setAttachments={setAttachments}
              isSending={isSending}
              error={error}
              agentMode={agentMode}
              onAgentModeChange={onAgentModeChange}
            />
          </div>
        </section>

        {/* Right: Dynamic Artifact Workspace */}
        {activeArtifact && !renderArtifactInMain && (
          <section
            className={`min-h-0 min-w-0 flex-1 flex-col bg-gray-50 dark:bg-[#070D1E] ${
              mobileShowWorkspace ? 'flex' : 'hidden md:flex'
            }`}
          >
            {/* Artifact Tabs & Revision Bar */}
            <div className="flex shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-gray-200 bg-white px-2.5 py-1.5 dark:border-[#1E305C] dark:bg-[#0B132B]">
              <div className="flex items-center gap-1">
                {artifacts.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => onSelectArtifact?.(art.id)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      art.id === activeArtifact.id
                        ? 'bg-blue-600 text-white'
                        : 'text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {art.type === 'cad' ? <Layers size={11} /> : <FileText size={11} />}
                    <span className="max-w-[140px] truncate">{art.title}</span>
                    <span className="opacity-75">v{art.revision}</span>
                  </button>
                ))}
              </div>
              <span className="shrink-0 text-[10px] font-mono text-gray-400">
                {activeArtifact.workspaceType}
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <ArtifactWorkspaceRenderer
                artifact={activeArtifact}
                isDark={isDark}
                onUpdateArtifact={onUpdateArtifactData}
                onSubmitFormResult={onSubmitFormResult}
              />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
