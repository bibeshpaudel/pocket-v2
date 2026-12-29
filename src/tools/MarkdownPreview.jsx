// Pocket — Markdown Previewer. Full GFM (tables, task lists, strikethrough, footnotes),
// LaTeX math via KaTeX (inline $…$ and block $$…$$), code syntax highlighting, sanitized
// output, and .md file import (button + drag-and-drop). Autosaves per document and per tab
// (see markdown-docs.js). Built from DS primitives + tokens.
import React from "react";
import { flushSync } from "react-dom";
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
import { MarkdownTemplates } from "./MarkdownTemplates.jsx";
import { MarkdownSavedDocs } from "./MarkdownSavedDocs.jsx";
import { useMarkdownDocs } from "./use-markdown-docs.js";
import { renderDocument, render, CODE_LANGUAGES } from "./markdown-render.js";
import { MarkdownOutline, scrollToAnchor } from "./MarkdownOutline.jsx";
import { tocEdit } from "./markdown-outline.js";
import { useScrollSync } from "./use-scroll-sync.js";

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
const NEW_DOC = "new";
const OUTLINE_KEY = "pocket-md-outline";
const SYNC_KEY = "pocket-md-outline-sync";
const SCROLL_KEY = "pocket-md-scroll-sync";
const isNarrow = () => window.matchMedia("(max-width: 760px)").matches;

// A remembered on/off setting.
function useStoredFlag(key, initial) {
  const [on, setOn] = React.useState(() => {
    try { const v = localStorage.getItem(key); return v === null ? initial : v === "1"; } catch (e) { return initial; }
  });
  const set = (next) => {
    setOn(next);
    try { localStorage.setItem(key, next ? "1" : "0"); } catch (e) { /* not remembered */ }
  };
  return [on, set];
}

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
  if (doc.notice === "deleted") return <Badge kind="warn" dot>Deleted</Badge>;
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
  deleted: "This document was deleted in another tab. Editing it will save it again.",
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
      ) : doc.notice === "deleted" ? (
        <>
          <Button variant="secondary" size="sm" onClick={docs.restore}>Keep it</Button>
          <Button variant="ghost" size="sm" onClick={docs.discard}>Close it</Button>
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
  const [picking, setPicking] = React.useState(false); // the template picker is open
  const [managing, setManaging] = React.useState(false); // the saved-documents dialog is open
  const fileRef = React.useRef(null);
  const editorRef = React.useRef(null);
  const rootRef = React.useRef(null);
  const gridRef = React.useRef(null);
  const [scroller, setScroller] = React.useState(null); // the preview's scrolling element
  const [outline, setOutline] = useStoredFlag(OUTLINE_KEY, false);
  const [sync, setSync] = useStoredFlag(SYNC_KEY, true);
  const [syncScroll, setSyncScroll] = useStoredFlag(SCROLL_KEY, true);
  const replaceAll = (text) => editorRef.current.replace(text);

  const deferred = React.useDeferredValue(input);
  const { html, headings, toc } = React.useMemo(() => renderDocument(deferred, { positions: true }), [deferred]);
  const scrollSync = useScrollSync(gridRef, { enabled: syncScroll, content: html, layout: { view, outline } });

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

  const insertTemplate = (text) => {
    replaceAll(text);
    if (scroller) scroller.scrollTop = 0;
  };

  const showEditor = view !== "Preview";
  const showPreview = view !== "Editor";

  const goTo = (heading, focus) => {
    scrollSync.lead(); // the preview's smooth scroll must not be cut short by the editor's jump
    if (scroller && scrollToAnchor(scroller, heading.id)) {
      // Stacked panels on narrow screens: bring the preview itself into view too.
      if (isNarrow()) gridRef.current.scrollTo({ top: scroller.closest(".pkt-panel").offsetTop, behavior: "smooth" });
    }
    if (sync && showEditor && heading.line !== undefined) editorRef.current.goToLine(heading.line, focus);
  };
  const fromOutline = (heading) => {
    // Focusing would raise the on-screen keyboard over the preview.
    goTo(heading, !isNarrow());
    if (isNarrow()) setOutline(false);
  };

  // In-page links (table of contents, footnotes) scroll the preview, not the app's page or URL.
  const onPreviewClick = (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    let id = link.getAttribute("href").slice(1);
    try { id = decodeURIComponent(id); } catch (err) { /* not percent-encoded */ }
    const heading = headings.find((h) => h.id === id);
    if (heading) goTo(heading, false);
    else scrollToAnchor(scroller, id);
  };

  const writeToc = () => {
    if (!showEditor) flushSync(() => setView("Split")); // edits go through the visible textarea
    const source = input.replace(/\r\n?/g, "\n");
    const now = renderDocument(source); // the preview's copy may lag behind typing
    editorRef.current.edit(tocEdit(source, now.headings, now.toc));
  };

  return (
    <div ref={rootRef} style={{ display: "flex", flexDirection: "column", gap: 12, height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <SegmentedControl options={["Split", "Editor", "Preview"]} value={view} onChange={setView} />
        <Button variant={outline ? "secondary" : "ghost"} size="sm" icon="list-tree" aria-pressed={outline}
          onClick={() => setOutline(!outline)}>Outline</Button>
        <DocPicker doc={doc} docs={docs} />
        {doc.docs.length ? (
          <Button variant="ghost" size="sm" icon="trash-2"
            onClick={() => { docs.flush(); docs.refreshDocs(); setManaging(true); }}>Saved files</Button>
        ) : null}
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

      <div ref={gridRef} style={{ position: "relative", flex: 1, minHeight: 0, display: "grid", gap: 14,
        gridTemplateColumns: (outline ? "minmax(180px, 240px) " : "") + (showEditor && showPreview ? "1fr 1fr" : "1fr") }}>
        {outline ? (
          <MarkdownOutline key={doc.docId} headings={headings} scroller={showPreview ? scroller : null}
            hasToc={!!toc} sync={sync} onSync={setSync} onNavigate={fromOutline} onToc={writeToc}
            onClose={() => setOutline(false)} />
        ) : null}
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
                onTemplates={() => setPicking(true)}
                syncScroll={syncScroll} onSyncScroll={setSyncScroll}
                languages={CODE_LANGUAGES} placeholder="Type or drop a .md file here…" />
            </Panel>
          </div>

        {showPreview ? (
          <Panel title="Preview" variant="raised">
            {html ? (
              <div className="pkt-md-scroll" ref={setScroller} onClick={onPreviewClick}>
                <div className="pkt-md" dangerouslySetInnerHTML={{ __html: html }} />
              </div>
            ) : (
              <div className="pkt-md-empty">Nothing to preview yet. Type Markdown or import a file.</div>
            )}
          </Panel>
        ) : null}
      </div>
      {managing ? (
        <MarkdownSavedDocs docs={doc.docs} currentId={doc.docId} onDelete={docs.remove}
          onDeleteAll={docs.removeAll} onClose={() => setManaging(false)} />
      ) : null}
      {picking ? (
        <MarkdownTemplates hasContent={!!input.trim()} onInsert={insertTemplate} onClose={() => setPicking(false)} />
      ) : null}
    </div>
  );
}
