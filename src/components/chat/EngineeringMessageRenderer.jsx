import React, { useState, useMemo, useCallback } from "react";
import {
  Check,
  Copy,
  ChevronDown,
  ChevronUp,
  Maximize2,
  FileCode2,
  Box,
  Layers,
  ArrowUpRight,
  ExternalLink,
  Table as TableIcon,
  Calculator,
  Download,
  AlertCircle,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

/**
 * EngineeringMessageRenderer
 *
 * Professional rendering for engineering chat outputs:
 * 1. Mini-IDE style code blocks with copy, syntax accents, line numbers, and expand/collapse
 * 2. 2D CAD and BIM snippets with preview badges, stats, and workbench links
 * 3. BOQ and engineering calculation tables with proper alignment, formatting, and CSV export
 * 4. Structured markdown formatting (headings, lists, inline code, status tags)
 */

/* ----------------------------------------------------------- Helpers */

function isNumericValue(val) {
  if (typeof val !== "string") return false;
  const clean = val.replace(/,/g, "").trim();
  return clean !== "" && !isNaN(Number(clean));
}

function formatNumberCell(val) {
  const clean = val.replace(/,/g, "").trim();
  const num = Number(clean);
  if (!isNaN(num) && clean.length > 0) {
    return num.toLocaleString(undefined, {
      minimumFractionDigits: clean.includes(".") ? clean.split(".")[1].length : 0,
      maximumFractionDigits: 4,
    });
  }
  return val;
}

/* ----------------------------------------------------------- Table Component */

function BOQTableBlock({ lines }) {
  const [copied, setCopied] = useState(false);

  const { headers, alignments, rows } = useMemo(() => {
    if (lines.length < 2) return { headers: [], alignments: [], rows: [] };

    const splitRow = (line) =>
      line
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim());

    const rawHeaders = splitRow(lines[0]);
    const alignLine = splitRow(lines[1]);
    const aligns = alignLine.map((cell) => {
      if (cell.startsWith(":") && cell.endsWith(":")) return "center";
      if (cell.endsWith(":")) return "right";
      return "left";
    });

    const dataRows = [];
    for (let i = 2; i < lines.length; i++) {
      if (lines[i].trim() && lines[i].includes("|")) {
        dataRows.push(splitRow(lines[i]));
      }
    }

    return { headers: rawHeaders, alignments: aligns, rows: dataRows };
  }, [lines]);

  const copyCSV = useCallback(() => {
    const csvContent = [
      headers.join(","),
      ...rows.map((row) =>
        row
          .map((c) => {
            const clean = c.replace(/"/g, '""');
            return clean.includes(",") || clean.includes("\n") ? `"${clean}"` : clean;
          })
          .join(",")
      ),
    ].join("\n");

    navigator.clipboard.writeText(csvContent).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [headers, rows]);

  if (!headers.length) return null;

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-[#1E305C] dark:bg-[#0B132B]/90">
      <div className="flex items-center justify-between border-b border-gray-150 bg-gray-50/80 px-3 py-1.5 text-xs text-gray-700 dark:border-[#1E305C] dark:bg-[#0B132B]/60 dark:text-slate-300">
        <div className="flex items-center gap-1.5 font-medium">
          <TableIcon size={14} className="text-amber-500" />
          <span>BOQ / Engineering Table</span>
          <span className="text-[10px] text-gray-400 dark:text-slate-500">
            ({rows.length} {rows.length === 1 ? "entry" : "entries"})
          </span>
        </div>
        <button
          type="button"
          onClick={copyCSV}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-gray-600 hover:bg-gray-200 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
          title="Copy table as CSV"
        >
          {copied ? (
            <>
              <Check size={12} className="text-green-600 dark:text-green-400" />
              <span className="text-green-600 dark:text-green-400">Copied CSV</span>
            </>
          ) : (
            <>
              <Copy size={12} />
              <span>Copy CSV</span>
            </>
          )}
        </button>
      </div>

      <div className="max-h-96 w-full overflow-x-auto overflow-y-auto">
        <table className="w-full min-w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-100 font-semibold text-gray-800 dark:border-[#1E305C] dark:bg-[#111C38]/90 dark:text-slate-200">
            <tr>
              {headers.map((h, i) => {
                const align = alignments[i] || (isNumericValue(rows[0]?.[i] || "") ? "right" : "left");
                return (
                  <th
                    key={i}
                    className={`whitespace-nowrap px-3 py-2 ${
                      align === "right"
                        ? "text-right"
                        : align === "center"
                        ? "text-center"
                        : "text-left"
                    }`}
                  >
                    {h}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-slate-800/60">
            {rows.map((row, rIdx) => {
              const isTotalRow = row.some((cell) =>
                /total|sum|aggregate/i.test(cell)
              );
              return (
                <tr
                  key={rIdx}
                  className={`transition-colors ${
                    isTotalRow
                      ? "bg-amber-500/10/70 font-semibold text-blue-900 dark:bg-blue-950/30 dark:text-blue-200"
                      : rIdx % 2 === 1
                      ? "bg-gray-50/40 dark:bg-[#0B132B]/30"
                      : ""
                  } hover:bg-gray-100/60 dark:hover:bg-slate-800/40`}
                >
                  {row.map((cell, cIdx) => {
                    const isNum = isNumericValue(cell);
                    const align = alignments[cIdx] || (isNum ? "right" : "left");
                    return (
                      <td
                        key={cIdx}
                        className={`px-3 py-1.5 ${
                          align === "right"
                            ? "text-right font-mono tabular-nums"
                            : align === "center"
                            ? "text-center"
                            : "text-left"
                        } text-gray-800 dark:text-slate-200`}
                      >
                        {isNum ? formatNumberCell(cell) : cell}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- CAD Preview Block */

function CADPreviewBlock({ language, code }) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  const isSvg = /<svg[\s\S]*<\/svg>/i.test(code);
  const isDxf = language.toLowerCase() === "dxf" || /SECTION\s+HEADER/i.test(code);

  const entityCount = useMemo(() => {
    if (isDxf) {
      const lines = code.split("\n");
      const entities = lines.filter((l) => /^(LINE|LWPOLYLINE|CIRCLE|ARC|TEXT|MTEXT)$/i.test(l.trim()));
      return entities.length || lines.length;
    }
    return 0;
  }, [code, isDxf]);

  const copyCode = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-amber-500/20 bg-white shadow-sm dark:border-blue-900/50 dark:bg-[#0B132B]">
      <div className="flex items-center justify-between border-b border-blue-100 bg-amber-500/10/70 px-3 py-2 dark:border-blue-900/40 dark:bg-blue-950/40">
        <div className="flex items-center gap-2">
          <Box size={16} className="text-amber-500" />
          <span className="text-xs font-semibold text-blue-900 dark:text-blue-200">
            {isSvg ? "2D Drawing Graphic" : isDxf ? "2D CAD DXF Drawing" : "CAD / BIM Model Output"}
          </span>
          {entityCount > 0 && (
            <span className="rounded-full bg-blue-200/60 px-2 py-0.5 text-[10px] font-medium text-blue-800 dark:bg-blue-900/60 dark:text-blue-300">
              {entityCount} entities
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate("/interop/cad-bim")}
            className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-600 transition-colors"
          >
            <span>Open Workbench</span>
            <ArrowUpRight size={12} />
          </button>
          <button
            type="button"
            onClick={copyCode}
            className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {copied ? <Check size={12} className="text-green-600" /> : <Copy size={12} />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>

      {isSvg ? (
        <div
          className="flex items-center justify-center p-4 bg-gray-50 dark:bg-[#070D1E]/60 max-h-80 overflow-auto"
          dangerouslySetInnerHTML={{ __html: code }}
        />
      ) : (
        <div className="p-3">
          <div className="flex items-center justify-between text-xs text-gray-500 dark:text-slate-400 mb-2">
            <span>Parametric CAD data ready for 2D drafting or structural import.</span>
            <button
              type="button"
              onClick={() => setShowRaw(!showRaw)}
              className="text-amber-500 hover:underline dark:text-amber-400"
            >
              {showRaw ? "Hide raw CAD code" : "Inspect raw CAD code"}
            </button>
          </div>
          {showRaw && (
            <pre className="max-h-60 overflow-x-auto rounded bg-gray-950 p-2.5 font-mono text-[11px] text-green-400">
              <code>{code}</code>
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- Code Block */

function CodeBlock({ language, filename, code }) {
  const [copied, setCopied] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  const lines = useMemo(() => code.split("\n"), [code]);
  const isLong = lines.length > 14;

  const copyCode = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const displayLanguage = (language || "code").toUpperCase();

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-gray-200 bg-gray-950 text-slate-100 shadow-sm dark:border-[#1E305C]">
      {/* Code Header / Mini-IDE bar */}
      <div className="flex items-center justify-between border-b border-gray-800 bg-gray-900/90 px-3 py-1.5 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5 mr-1" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
          </span>
          <span className="rounded bg-gray-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-400">
            {displayLanguage}
          </span>
          {filename && (
            <span className="font-mono text-[11px] text-slate-300">{filename}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isLong && (
            <button
              type="button"
              onClick={() => setIsExpanded(!isExpanded)}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-slate-400 hover:bg-gray-800 hover:text-slate-200 transition-colors"
            >
              {isExpanded ? (
                <>
                  <ChevronUp size={12} />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <ChevronDown size={12} />
                  <span>Expand ({lines.length} lines)</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={copyCode}
            className="inline-flex items-center gap-1 rounded bg-gray-800 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:bg-gray-700 hover:text-white transition-colors"
          >
            {copied ? (
              <>
                <Check size={12} className="text-green-400" />
                <span className="text-green-400">Copied</span>
              </>
            ) : (
              <>
                <Copy size={12} />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Code Content */}
      <div
        className={`overflow-x-auto p-3 font-mono text-xs leading-relaxed transition-all ${
          !isExpanded && isLong ? "max-h-64 overflow-y-hidden relative" : "max-h-[600px] overflow-y-auto"
        }`}
      >
        <pre className="table min-w-full">
          {lines.map((line, idx) => (
            <div key={idx} className="table-row hover:bg-white/5">
              <span className="table-cell select-none pr-3 text-right text-[10px] text-slate-600 font-mono">
                {idx + 1}
              </span>
              <span className="table-cell whitespace-pre text-slate-200 font-mono">
                {line || " "}
              </span>
            </div>
          ))}
        </pre>
        {!isExpanded && isLong && (
          <div className="absolute inset-x-0 bottom-0 flex h-14 items-end justify-center bg-gradient-to-t from-gray-950 to-transparent pb-2">
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="rounded-full border border-gray-700 bg-gray-900 px-3 py-0.5 text-[11px] text-amber-400 hover:bg-gray-800"
            >
              Show all {lines.length} lines
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- Paragraph & Inline Markdown */

function renderInlineMarkdown(text) {
  // Bold, italic, backtick code, engineering checks (PASS/FAIL)
  const parts = [];
  let remaining = text;
  let key = 0;

  // Regex patterns
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\b(PASS|FAIL|WARNING|CHECK)\b)/g;
  let match;
  let lastIdx = 0;

  while ((match = tokenRegex.exec(remaining)) !== null) {
    if (match.index > lastIdx) {
      parts.push(remaining.substring(lastIdx, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-gray-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-amber-500 dark:bg-[#111C38] dark:text-blue-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token === "PASS") {
      parts.push(
        <span
          key={key++}
          className="inline-flex items-center rounded px-1.5 py-0.2 font-mono text-[10px] font-bold uppercase tracking-wider bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300 border border-green-300/60"
        >
          PASS
        </span>
      );
    } else if (token === "FAIL") {
      parts.push(
        <span
          key={key++}
          className="inline-flex items-center rounded px-1.5 py-0.2 font-mono text-[10px] font-bold uppercase tracking-wider bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300/60"
        >
          FAIL
        </span>
      );
    } else if (token === "WARNING" || token === "CHECK") {
      parts.push(
        <span
          key={key++}
          className="inline-flex items-center rounded px-1.5 py-0.2 font-mono text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300/60"
        >
          {token}
        </span>
      );
    }

    lastIdx = match.index + token.length;
  }

  if (lastIdx < remaining.length) {
    parts.push(remaining.substring(lastIdx));
  }

  return parts;
}

/* ----------------------------------------------------------- Main Renderer */

export function EngineeringMessageRenderer({ content, isUser = false }) {
  if (!content) return null;
  if (isUser) {
    return <div className="whitespace-pre-wrap break-words">{content}</div>;
  }

  // Parse blocks: code fences, tables, headers, lists, paragraphs
  const lines = content.split("\n");
  const blocks = [];
  let currentTable = [];
  let inCodeFence = false;
  let codeLang = "";
  let codeFilename = "";
  let codeLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check code fence
    const codeStartMatch = line.match(/^```(\w+)?(?::([\w.\-]+))?/);
    if (!inCodeFence && codeStartMatch) {
      if (currentTable.length > 0) {
        blocks.push({ type: "table", lines: currentTable });
        currentTable = [];
      }
      inCodeFence = true;
      codeLang = codeStartMatch[1] || "";
      codeFilename = codeStartMatch[2] || "";
      codeLines = [];
      continue;
    }

    if (inCodeFence) {
      if (line.startsWith("```")) {
        inCodeFence = false;
        blocks.push({
          type: "code",
          language: codeLang,
          filename: codeFilename,
          code: codeLines.join("\n"),
        });
        codeLines = [];
      } else {
        codeLines.push(line);
      }
      continue;
    }

    // Check table row
    if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
      currentTable.push(line.trim());
      continue;
    } else if (currentTable.length > 0) {
      blocks.push({ type: "table", lines: currentTable });
      currentTable = [];
    }

    // Headers
    if (line.startsWith("### ")) {
      blocks.push({ type: "h3", text: line.slice(4) });
    } else if (line.startsWith("## ")) {
      blocks.push({ type: "h2", text: line.slice(3) });
    } else if (line.startsWith("# ")) {
      blocks.push({ type: "h1", text: line.slice(2) });
    } else if (line.startsWith("> [!NOTE]") || line.startsWith("> [!TIP]")) {
      blocks.push({ type: "callout", text: line.replace(/^> \[[^\]]+\]\s*/, "") });
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      blocks.push({ type: "bullet", text: line.slice(2) });
    } else if (/^\d+\.\s/.test(line)) {
      const match = line.match(/^(\d+)\.\s(.*)/);
      blocks.push({ type: "ordered", num: match[1], text: match[2] });
    } else if (line.trim() === "") {
      blocks.push({ type: "break" });
    } else {
      blocks.push({ type: "text", text: line });
    }
  }

  // Trailing open blocks
  if (inCodeFence && codeLines.length > 0) {
    blocks.push({
      type: "code",
      language: codeLang,
      filename: codeFilename,
      code: codeLines.join("\n"),
    });
  }
  if (currentTable.length > 0) {
    blocks.push({ type: "table", lines: currentTable });
  }

  return (
    <div className="space-y-1.5 leading-relaxed text-xs sm:text-sm">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "code": {
            const langLower = (block.language || "").toLowerCase();
            if (["dxf", "cad", "dwg", "svg"].includes(langLower) || /<svg/i.test(block.code)) {
              return (
                <CADPreviewBlock
                  key={idx}
                  language={block.language}
                  code={block.code}
                />
              );
            }
            return (
              <CodeBlock
                key={idx}
                language={block.language}
                filename={block.filename}
                code={block.code}
              />
            );
          }
          case "table":
            return <BOQTableBlock key={idx} lines={block.lines} />;
          case "h1":
            return (
              <h2
                key={idx}
                className="mt-3 text-base font-bold text-gray-900 dark:text-white"
              >
                {renderInlineMarkdown(block.text)}
              </h2>
            );
          case "h2":
            return (
              <h3
                key={idx}
                className="mt-2 text-sm font-bold text-gray-800 dark:text-slate-100"
              >
                {renderInlineMarkdown(block.text)}
              </h3>
            );
          case "h3":
            return (
              <h4
                key={idx}
                className="mt-2 text-xs font-semibold text-gray-800 dark:text-slate-200"
              >
                {renderInlineMarkdown(block.text)}
              </h4>
            );
          case "bullet":
            return (
              <div key={idx} className="flex items-start gap-2 pl-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <div className="flex-1">{renderInlineMarkdown(block.text)}</div>
              </div>
            );
          case "ordered":
            return (
              <div key={idx} className="flex items-start gap-2 pl-2 font-mono">
                <span className="shrink-0 text-amber-500 font-bold">
                  {block.num}.
                </span>
                <div className="flex-1 font-sans">{renderInlineMarkdown(block.text)}</div>
              </div>
            );
          case "callout":
            return (
              <div
                key={idx}
                className="my-2 flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10/60 p-2.5 text-xs text-blue-900 dark:border-blue-900/40 dark:bg-blue-950/30 dark:text-blue-200"
              >
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-amber-500" />
                <div>{renderInlineMarkdown(block.text)}</div>
              </div>
            );
          case "break":
            return <div key={idx} className="h-1" />;
          case "text":
          default:
            return (
              <p key={idx} className="break-words">
                {renderInlineMarkdown(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}

export default EngineeringMessageRenderer;
