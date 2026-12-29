// Pocket — Markdown Previewer. Full GFM (tables, task lists, strikethrough, footnotes),
// LaTeX math via KaTeX (inline $…$ and block $$…$$), code syntax highlighting, sanitized
// output, and .md file import (button + drag-and-drop). Autosaves per document and per tab
// (see markdown-docs.js). Built from DS primitives + tokens.
import React from "react";
import { Marked } from "marked";
import { markedHighlight } from "marked-highlight";
import markedKatex from "marked-katex-extension";
import markedFootnote from "marked-footnote";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import "katex/dist/katex.min.css";
import { Panel } from "../../Pocket Design System/components/surfaces/Panel.jsx";
import { MarkdownEditor } from "./MarkdownEditor.jsx";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { IconButton } from "../../Pocket Design System/components/core/IconButton.jsx";
import { SegmentedControl } from "../../Pocket Design System/components/forms/SegmentedControl.jsx";
import { Select } from "../../Pocket Design System/components/forms/Select.jsx";
import { Badge } from "../../Pocket Design System/components/core/Badge.jsx";
import { docTitle } from "./markdown-docs.js";
import { MARKDOWN_CSS } from "./markdown-css.js";
import { MarkdownExportMenu } from "./MarkdownExportMenu.jsx";
import { useMarkdownDocs } from "./use-markdown-docs.js";

// One configured Marked instance (highlight + math + footnotes + GFM).
const marked = new Marked(
  markedHighlight({
    langPrefix: "hljs language-",
    highlight(code, lang) {
      const language = lang && hljs.getLanguage(lang) ? lang : "plaintext";
      try { return hljs.highlight(code, { language }).value; } catch (e) { return code; }
    },
  })
);
marked.use(markedKatex({ throwOnError: false, nonStandard: true }));
marked.use(markedFootnote());
marked.setOptions({ gfm: true, breaks: false });

// Block math ($$…$$) only parses when the delimiters sit on their own block. Many people
// write it right under a line of text with no blank line, so surround standalone `$$`
// delimiter lines with blank lines — but never touch fenced code blocks.
function ensureMathBlocks(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inFence = false, fenceTok = "", inMath = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    const fence = t.match(/^(```|~~~)/);
    if (!inMath && fence) {
      if (!inFence) { inFence = true; fenceTok = fence[1]; }
      else if (t.startsWith(fenceTok)) { inFence = false; }
      out.push(line);
      continue;
    }
    if (inFence) { out.push(line); continue; }
    if (t === "$$") {
      if (!inMath) {
        if (out.length && out[out.length - 1].trim() !== "") out.push("");
        out.push(line);
        inMath = true;
      } else {
        out.push(line);
        inMath = false;
        if (i + 1 < lines.length && lines[i + 1].trim() !== "") out.push("");
      }
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

function render(md) {
  if (!md.trim()) return "";
  const raw = marked.parse(ensureMathBlocks(md));
  return DOMPurify.sanitize(raw);
}

const SAMPLE = `# Markdown Previewer

Supports **GitHub-flavored** Markdown, _scientific_ notation, and full LaTeX math.

## Text & lists

- Bold **text**, italic _text_, ~~strikethrough~~, \`inline code\`
- [Links](https://pocket.dev) and footnotes[^1]

1. First
2. Second
   - nested item

- [x] Completed task
- [ ] Pending task

## Table

| Element  | Symbol | Z |
|----------|--------|--:|
| Hydrogen | H      | 1 |
| Helium   | He     | 2 |

## Math

Inline — the mass–energy relation is $E = mc^2$.

Block:

$$
\\int_0^\\infty e^{-x}\\,dx = 1 \\qquad \\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}
$$

## Code

\`\`\`js
function fib(n) {
  return n < 2 ? n : fib(n - 1) + fib(n - 2);
}
\`\`\`

> Everything renders locally in your browser.

[^1]: Footnotes are supported too.
`;

const css = `
.pkt-md-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 22px; }
.pkt-md-empty { display: grid; place-items: center; flex: 1; color: var(--text-tertiary); font-size: var(--text-sm); }
.pkt-md-drop { outline: 2px dashed var(--accent); outline-offset: -6px; }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-md")) {
  const s = document.createElement("style"); s.id = "pkt-css-md"; s.textContent = MARKDOWN_CSS + css;
  document.head.appendChild(s);
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const CODE_LANGUAGES = hljs.listLanguages();
const NEW_DOC = "new";

// Reopen earlier documents. Hidden until there is something to switch to.
function DocPicker({ doc, docs }) {
  const others = doc.docs.filter((d) => d.id !== doc.docId);
  if (!others.length) return null;
  const label = (d) => d.title + (d.isCopy ? " (copy)" : "") + " · " + new Date(d.updatedAt).toLocaleDateString();
  return (
    <Select aria-label="Saved documents" value={doc.docId}
      onChange={(e) => (e.target.value === NEW_DOC ? docs.newDoc() : docs.openDoc(e.target.value))}
      options={[
        { value: doc.docId, label: docTitle(doc.content) },
        ...others.map((d) => ({ value: d.id, label: label(d) })),
        { value: NEW_DOC, label: "New document" },
      ]} />
  );
}

function SaveStatus({ doc }) {
  if (doc.status === "failed") {
    return (
      <span title="Browser storage is full or blocked. Your text is still here; copy it somewhere safe.">
        <Badge kind="danger" dot>Save failed</Badge>
      </span>
    );
  }
  if (doc.status === "saving") return <Badge>Saving...</Badge>;
  if (doc.notice === "stale" || doc.notice === "forked") return <Badge kind="warn" dot>Edited in another tab</Badge>;
  if (doc.status === "saved") {
    return <span title={doc.shared ? "Also open in another tab" : "Saved in this browser"}><Badge>{doc.shared ? "Saved · open in another tab" : "Saved"}</Badge></span>;
  }
  return null;
}

const NOTICES = {
  stale: "This document was changed in another tab. Your view has not been replaced.",
  forked: "This document was also edited in another tab. Your version is kept as a separate copy.",
  corrupt: "The saved document could not be read, so a new one was started.",
};

function DocNotice({ doc, docs }) {
  if (!doc.notice) return null;
  return (
    <div role="status" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
      <span style={{ marginRight: 6 }}>{NOTICES[doc.notice]}</span>
      {doc.notice === "stale" ? (
        <>
          <Button variant="secondary" size="sm" onClick={docs.openOther}>Load latest</Button>
          <Button variant="ghost" size="sm" onClick={docs.keepMine}>Keep mine as a copy</Button>
        </>
      ) : (
        <>
          {doc.notice === "forked" ? <Button variant="secondary" size="sm" onClick={docs.openOther}>Open other version</Button> : null}
          <Button variant="ghost" size="sm" onClick={docs.dismiss}>Dismiss</Button>
        </>
      )}
    </div>
  );
}

export default function MarkdownPreviewScreen() {
  const [doc, docs] = useMarkdownDocs(SAMPLE);
  const input = doc.content;
  const setInput = docs.setContent;
  const [view, setView] = React.useState("Split");
  const [dragging, setDragging] = React.useState(false);
  const fileRef = React.useRef(null);
  const editorRef = React.useRef(null);
  const rootRef = React.useRef(null);
  const replaceAll = (text) => editorRef.current.replace(text);

  const deferred = React.useDeferredValue(input);
  const html = React.useMemo(() => render(deferred), [deferred]);

  const readFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    const token = docs.loadToken();
    // Ignore the file if the user switched documents while it was being read.
    reader.onload = () => { if (docs.loadToken() === token) replaceAll(String(reader.result || "")); };
    reader.readAsText(file);
  };
  const onPick = (e) => { readFile(e.target.files && e.target.files[0]); e.target.value = ""; };
  const onDrop = (e) => {
    e.preventDefault(); setDragging(false);
    readFile(e.dataTransfer.files && e.dataTransfer.files[0]);
  };

  // Ctrl+F (⌘F on macOS) opens Find and Replace instead of the browser's find. The listener
  // lives only while this tool is mounted, so everywhere else the shortcut is untouched.
  React.useEffect(() => {
    const onKey = (e) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.defaultPrevented || e.key.toLowerCase() !== "f") return;
      // Fields outside this tool (sidebar search, command palette) keep the browser's find.
      if (e.target.closest?.("input, textarea, select, [contenteditable]") && !rootRef.current.contains(e.target)) return;
      e.preventDefault();
      setView((v) => (v === "Preview" ? "Split" : v));
      editorRef.current.find();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showEditor = view !== "Preview";
  const showPreview = view !== "Editor";

  return (
    <div ref={rootRef} style={{ display: "flex", flexDirection: "column", gap: 12, height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <SegmentedControl options={["Split", "Editor", "Preview"]} value={view} onChange={setView} />
        <DocPicker doc={doc} docs={docs} />
        <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <SaveStatus doc={doc} />
          <Button variant="secondary" size="sm" icon="upload" onClick={() => fileRef.current && fileRef.current.click()}>Import .md</Button>
          <Button variant="ghost" size="sm" icon="rotate-ccw" onClick={() => replaceAll(SAMPLE)}>Sample</Button>
          <MarkdownExportMenu markdown={input} render={render} />
        </span>
        <input ref={fileRef} type="file" accept=".md,.markdown,.mdx,.txt,text/markdown,text/plain"
          style={{ display: "none" }} onChange={onPick} />
      </div>
      <DocNotice doc={doc} docs={docs} />

      <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: showEditor && showPreview ? "1fr 1fr" : "1fr", gap: 14 }}>
        {/* Hidden rather than unmounted in Preview view, so undo history survives. */}
          <div style={{ display: showEditor ? "flex" : "none", minHeight: 0, minWidth: 0 }}
            className={dragging ? "pkt-md-drop" : undefined}
            onDragOver={(e) => { e.preventDefault(); if (!dragging) setDragging(true); }}
            onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
            onDrop={onDrop}>
            <Panel title="Markdown" variant="sunken" meta={input.length.toLocaleString() + " chars"}
              actions={<IconButton icon="x" label="Clear" size="sm" onClick={() => replaceAll("")} />}
              style={{ flex: 1, minWidth: 0 }}>
              {/* Keyed per loaded document: undo must never cross documents. */}
              <MarkdownEditor key={docs.loadToken()} ref={editorRef} value={input} onChange={setInput}
                languages={CODE_LANGUAGES} placeholder="Type or drop a .md file here…" />
            </Panel>
          </div>

        {showPreview ? (
          <Panel title="Preview" variant="raised">
            {html ? (
              <div className="pkt-md-scroll">
                <div className="pkt-md" dangerouslySetInnerHTML={{ __html: html }} />
              </div>
            ) : (
              <div className="pkt-md-empty">Nothing to preview yet. Type Markdown or import a file.</div>
            )}
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
