/**
 * Phase 13 — Unified Agentic Chat + Dynamic Artifact Workspace Shell.
 *
 * Desktop: Conversation + execution timeline on the left; dynamic artifact
 *          workspace on the right (expands when an artifact is opened).
 * Mobile:  Chat-first; opening an artifact focuses the workspace full-screen
 *          with a Back-to-Chat button integrated with NavigationContext.
 */
import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  MessageSquare,
  X,
} from 'lucide-react';
import EngineeringMessageRenderer from './EngineeringMessageRenderer';
import AgentComposer from './AgentComposer';
import ArtifactWorkspaceRenderer from './ArtifactWorkspaceRenderer';
import { useNavigationController } from '../../navigation/NavigationContext';
import { createArtifactRecord } from '../../agent/artifactRegistry';

export default function AgentWorkspaceShell({
  open,
  onClose,
  messages = [],
  timeline = [],
  artifacts = [],
  activeArtifactId,
  onSelectArtifact,
  onAddOrReviseArtifact,
  onUpdateArtifactData,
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
}) {
  const nav = useNavigationController();
  const [mobileShowWorkspace, setMobileShowWorkspace] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(false);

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

  const handleFormResult = ({ design, cad, parameters }) => {
    const rec = createArtifactRecord({
      type: 'cad',
      title: `Beam ${parameters.width_mm}×${parameters.depth_mm}mm Detail`,
      sourceTool: 'cad_draw',
      data: { ...cad, parameters, design },
      fileRef: cad?.dxf_api_url,
    });
    onAddOrReviseArtifact?.(rec);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-white dark:bg-black"
      style={{ height: '100dvh' }}
      role="dialog"
      aria-modal="true"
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
            <div className="rounded-lg bg-blue-600/10 p-1.5 text-blue-600 dark:text-blue-400">
              <MessageSquare size={16} />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-gray-900 dark:text-white">
              Fundi Engineering Workspace
            </h2>
            <p className="truncate text-[10px] text-gray-500 dark:text-slate-400">
              {artifacts.length} artifact(s) · {agentMode === 'development' ? 'Deterministic Dev Agent' : 'Fundi AI Model'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {activeArtifact && (
            <button
              type="button"
              onClick={() => setChatCollapsed((v) => !v)}
              className="hidden md:inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {chatCollapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
              {chatCollapsed ? 'Show Chat' : 'Expand Workspace'}
            </button>
          )}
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
            chatCollapsed && activeArtifact
              ? 'hidden'
              : activeArtifact
                ? 'w-full md:w-[42%] lg:w-[38%]'
                : 'w-full'
          }`}
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4">
            <div className="mx-auto max-w-3xl space-y-4">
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
        {activeArtifact && (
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
                onSubmitFormResult={handleFormResult}
              />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
