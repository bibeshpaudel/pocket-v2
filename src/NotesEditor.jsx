// Pocket Notes — the rich-text editor: formatting toolbar, link bar and the Tiptap
// surface. Loaded lazily by Notes.jsx. Mounted once per note (keyed by id), so undo
// history never crosses notes and `note` is only read on mount.
import React from "react";
import { getSchema } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { useEditor, useEditorState, EditorContent } from "@tiptap/react";
import { IconButton } from "../Pocket Design System/components/core/IconButton.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { Input } from "../Pocket Design System/components/forms/Input.jsx";
import { extensions, inputRules, pasteRules } from "./notes-extensions.js";
import { noteDoc, textToDoc, docToText, normalizeUrl } from "./notes-doc.js";
import { noteHref, noteIdOf } from "./notes-links.js";
import { displayTitle } from "./notes-title.js";
import { NotePicker } from "./NotePicker.jsx";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";
const SHIFT = isMac ? "⇧" : "Shift+";
const ALT = isMac ? "⌥" : "Alt+";

// `on` is what makes the button show as active; `can` is what greys it out.
const heading = (level) => ({
  id: "h" + level, label: "Heading " + level, keys: MOD + ALT + level,
  on: (e) => e.isActive("heading", { level }),
  can: (c) => c.toggleHeading({ level }), run: (c) => c.toggleHeading({ level }),
});
const mark = (id, label, keys, command) => ({
  id, label, keys, on: (e) => e.isActive(id), can: (c) => c[command](), run: (c) => c[command](),
});

// Links to notes and to the web are the same mark; the address tells them apart.
const linkedNote = (e) => (e.isActive("link") ? noteIdOf(e.getAttributes("link").href) : null);
const canLink = (c) => c.setLink({ href: "https://x" });

const GROUPS = [
  [
    { icon: "undo-2", id: "undo", label: "Undo", keys: MOD + "Z", can: (c) => c.undo(), run: (c) => c.undo() },
    { icon: "redo-2", id: "redo", label: "Redo", keys: MOD + SHIFT + "Z", can: (c) => c.redo(), run: (c) => c.redo() },
  ],
  [
    { icon: "bold", ...mark("bold", "Bold", MOD + "B", "toggleBold") },
    { icon: "italic", ...mark("italic", "Italic", MOD + "I", "toggleItalic") },
    { icon: "underline", ...mark("underline", "Underline", MOD + "U", "toggleUnderline") },
    { icon: "strikethrough", ...mark("strike", "Strikethrough", MOD + SHIFT + "S", "toggleStrike") },
    { icon: "code", ...mark("code", "Inline code", MOD + "E", "toggleCode") },
  ],
  [
    { icon: "heading-1", ...heading(1) },
    { icon: "heading-2", ...heading(2) },
    { icon: "heading-3", ...heading(3) },
  ],
  [
    { icon: "list", ...mark("bulletList", "Bullet list", MOD + SHIFT + "8", "toggleBulletList") },
    { icon: "list-ordered", ...mark("orderedList", "Numbered list", MOD + SHIFT + "7", "toggleOrderedList") },
    { icon: "list-todo", ...mark("taskList", "Checklist", MOD + SHIFT + "9", "toggleTaskList") },
  ],
  [
    { icon: "link", id: "link", label: "Link", keys: MOD + "K", on: (e) => e.isActive("link") && !linkedNote(e), can: canLink },
    { icon: "file-symlink", id: "noteLink", label: "Insert note link", keys: MOD + SHIFT + "K", on: (e) => !!linkedNote(e), can: canLink },
    { icon: "text-quote", ...mark("blockquote", "Blockquote", MOD + SHIFT + "B", "toggleBlockquote") },
    { icon: "square-code", ...mark("codeBlock", "Code block", MOD + ALT + "C", "toggleCodeBlock") },
    { icon: "minus", id: "rule", label: "Horizontal divider", can: (c) => c.setHorizontalRule(), run: (c) => c.setHorizontalRule() },
  ],
];
const ITEMS = GROUPS.flat();

const css = `
.pkt-rte {
  flex: 1; min-height: 0; display: flex; flex-direction: column;
  border: 1px solid var(--border-default); border-radius: var(--radius-md); background: var(--surface-raised);
}
.pkt-rte:focus-within { border-color: var(--border-strong); }
.pkt-rte__bar, .pkt-rte__link {
  flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 2px;
  padding: var(--space-1) var(--space-2); border-bottom: 1px solid var(--border-subtle);
}
.pkt-rte__link { gap: var(--space-2); }
.pkt-rte__div { width: 1px; height: 18px; margin: 0 var(--space-1); background: var(--border-default); }
.pkt-rte__note { display: inline-flex; gap: 2px; margin-left: auto; }
.pkt-rte__scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; overscroll-behavior: contain; cursor: text; }
.pkt-rte__scroll > div { flex: 1; display: flex; flex-direction: column; }
.pkt-rte .ProseMirror {
  flex: 1; outline: none; padding: var(--space-3) var(--space-4); overflow-wrap: anywhere;
  font-family: var(--font-sans); font-size: var(--text-sm); line-height: 1.6; color: var(--text-primary);
}
.pkt-rte .ProseMirror > * + * { margin-top: var(--space-1); }
.pkt-rte .ProseMirror :is(p, h1, h2, h3, ul, ol, pre, blockquote) { margin-bottom: 0; }
.pkt-rte .ProseMirror p { margin-top: 0; }
.pkt-rte .ProseMirror :is(h1, h2, h3) { font-weight: var(--weight-semibold); line-height: 1.3; margin-top: var(--space-3); }
.pkt-rte .ProseMirror > :first-child { margin-top: 0; }
.pkt-rte .ProseMirror h1 { font-size: 1.6em; }
.pkt-rte .ProseMirror h2 { font-size: 1.35em; }
.pkt-rte .ProseMirror h3 { font-size: 1.15em; }
.pkt-rte .ProseMirror :is(ul, ol) { padding-left: var(--space-6); }
.pkt-rte .ProseMirror ul[data-type="taskList"] { list-style: none; padding-left: 0; }
.pkt-rte .ProseMirror ul[data-type="taskList"] li { display: flex; gap: var(--space-2); }
.pkt-rte .ProseMirror ul[data-type="taskList"] li > label { flex: none; user-select: none; }
.pkt-rte .ProseMirror ul[data-type="taskList"] li > div { flex: 1; min-width: 0; }
.pkt-rte .ProseMirror ul[data-type="taskList"] input { accent-color: var(--accent); cursor: pointer; }
.pkt-rte .ProseMirror li[data-checked="true"] > div > p { text-decoration: line-through; color: var(--text-tertiary); }
.pkt-rte .ProseMirror a { color: var(--text-accent); text-decoration: underline; }
.pkt-rte .ProseMirror a[href^="#note/"] { cursor: pointer; }
.pkt-rte .ProseMirror a[href^="#note/"]:hover { background: var(--accent-soft); }
.pkt-rte .ProseMirror blockquote { margin-left: 0; margin-right: 0; padding-left: var(--space-3); border-left: 3px solid var(--border-strong); color: var(--text-secondary); }
.pkt-rte .ProseMirror hr { margin: var(--space-3) 0; border: none; border-top: 1px solid var(--border-default); }
.pkt-rte .ProseMirror hr.ProseMirror-selectednode { border-top-color: var(--accent); }
.pkt-rte .ProseMirror :is(code, pre) { font-family: var(--font-mono); font-size: 0.92em; }
.pkt-rte .ProseMirror :not(pre) > code { padding: 1px 4px; border-radius: var(--radius-sm); background: var(--surface-sunken); border: 1px solid var(--border-subtle); }
.pkt-rte .ProseMirror pre { padding: var(--space-3); border-radius: var(--radius-md); background: var(--code-bg); color: var(--code-fg); overflow-x: auto; white-space: pre; }
.pkt-rte .ProseMirror pre code { font-size: 1em; white-space: pre; overflow-wrap: normal; }
.pkt-rte--empty .ProseMirror > p:first-child::before {
  content: "Start typing… your note saves automatically."; float: left; height: 0; pointer-events: none; color: var(--text-tertiary);
}
/* 16px stops iOS from zooming the page when the editor is focused. */
@media (max-width: 640px) { .pkt-rte .ProseMirror, .pkt-rte .pkt-input { font-size: 16px; } }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-rte")) {
  const s = document.createElement("style"); s.id = "pkt-css-rte"; s.textContent = css;
  document.head.appendChild(s);
}

// Keep the editor's selection when a toolbar control is pressed.
const keepSelection = (e) => e.preventDefault();

// A stored doc the schema rejects opens as its plain text, never as an empty note.
function initialDoc(schema, note) {
  const doc = noteDoc(note);
  try {
    schema.nodeFromJSON(doc).check();
    return doc;
  } catch (e) {
    return textToDoc(note.content);
  }
}

function openLink(href) {
  const url = normalizeUrl(href);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}

function LinkBar({ initial, existing, onApply, onRemove, onCancel }) {
  const [url, setUrl] = React.useState(initial);
  const href = normalizeUrl(url);
  return (
    <form className="pkt-rte__link" onSubmit={(e) => { e.preventDefault(); if (href) onApply(href); }}>
      <Input aria-label="Link URL" mono autoFocus value={url} onChange={(e) => setUrl(e.target.value)}
        placeholder="https://" style={{ flex: "1 1 220px" }} />
      <Button type="submit" size="sm" disabled={!href}>{existing ? "Update" : "Add link"}</Button>
      {existing ? <Button variant="ghost" size="sm" onClick={() => openLink(initial)}>Open</Button> : null}
      {existing ? <Button variant="ghost" size="sm" onClick={onRemove}>Remove</Button> : null}
      <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
    </form>
  );
}

// Same place and buttons as LinkBar, for a link to another note.
function NoteLinkBar({ notes, existing, onPick, onOpen, onRemove, onCancel }) {
  return (
    <div className="pkt-rte__link" role="group" aria-label="Note link">
      <NotePicker notes={notes} label="Note to link to" autoFocus onPick={onPick} />
      {existing ? <Button variant="ghost" size="sm" title={`Open note (${ALT}Enter)`} onClick={onOpen}>Open</Button> : null}
      {existing ? <Button variant="ghost" size="sm" onClick={onRemove}>Remove</Button> : null}
      <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
    </div>
  );
}

/** `noteActions` are toolbar toggles for the note itself: { id, icon, label, on, run }.
    `readOnly` shows the note without the toolbar. `linkable()` returns the notes that can be
    linked to, and `onOpenNote(id)` follows a link to a note. */
export default function NotesEditor({ note, noteActions = [], autoFocus, readOnly = false, onChange, linkable, onOpenNote }) {
  // While a link bar is open: { url, existing }, or { notes, target } to link to a note.
  const [link, setLink] = React.useState(null);
  const openLinkBar = React.useRef(null);
  // The editor is created once, so it must reach the latest callback through a ref.
  const changed = React.useRef(onChange);
  changed.current = onChange;
  const openNote = React.useRef(null);
  openNote.current = onOpenNote;

  const [content] = React.useState(() => initialDoc(getSchema(extensions), note));

  const editor = useEditor({
    extensions,
    content,
    editable: !readOnly,
    enableInputRules: inputRules,
    enablePasteRules: pasteRules,
    autofocus: autoFocus ? "start" : false,
    editorProps: {
      attributes: { "aria-label": "Note content", role: "textbox", "aria-multiline": "true", "aria-readonly": String(readOnly) },
      handleKeyDown(view, e) {
        const mod = isMac ? e.metaKey : e.ctrlKey;
        if (e.key === "Enter" && e.altKey && !mod && !e.shiftKey) {
          const { $from } = view.state.selection;
          const mark = [...$from.marks(), ...($from.nodeAfter?.marks || [])].find((m) => m.type.name === "link");
          const id = mark && noteIdOf(mark.attrs.href);
          if (!id) return false;
          openNote.current(id);
          return true;
        }
        if (!mod || e.altKey || e.key.toLowerCase() !== "k") return false;
        e.preventDefault();
        e.stopPropagation(); // Ctrl+K would otherwise also open the command palette
        if (!readOnly) openLinkBar.current(e.shiftKey);
        return true;
      },
      handleClick(view, pos, e) {
        const a = (isMac ? e.metaKey : e.ctrlKey) && e.target.closest("a[href]");
        if (!a) return false;
        openLink(a.getAttribute("href")); // does nothing for a link to a note, see below
        return true;
      },
      // A plain click follows a link to a note. The browser must never do it: "#note/…" isn't a page.
      handleDOMEvents: {
        click(view, e) {
          const id = noteIdOf(e.target.closest?.("a[href]")?.getAttribute("href"));
          if (!id) return false;
          e.preventDefault();
          if (!e.shiftKey && window.getSelection().isCollapsed) openNote.current(id); // not after selecting text
          return true;
        },
        auxclick(view, e) {
          if (noteIdOf(e.target.closest?.("a[href]")?.getAttribute("href"))) e.preventDefault();
          return false;
        },
      },
      // ProseMirror's defaults drop blank lines on paste and double them on copy.
      clipboardTextParser(text, context, plain, view) {
        return Slice.maxOpen(view.state.schema.nodeFromJSON(textToDoc(text)).content);
      },
      clipboardTextSerializer(slice) {
        return docToText(slice.content.toJSON() || []);
      },
    },
    onUpdate: ({ editor }) => changed.current(editor.getJSON()),
  });

  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      empty: editor.isEmpty,
      items: ITEMS.map((it) => ({ on: !!it.on && it.on(editor), can: it.can(editor.can()) })),
    }),
  });

  openLinkBar.current = (toNote) => {
    if (!canLink(editor.can())) return; // e.g. inside a code block
    const target = linkedNote(editor);
    if (toNote || target) { setLink({ notes: linkable(), target }); return; }
    const href = editor.getAttributes("link").href || "";
    const { from, to } = editor.state.selection;
    const picked = editor.state.doc.textBetween(from, to).trim();
    setLink({ url: href || (normalizeUrl(picked) ? picked : ""), existing: !!href });
  };

  const closeLinkBar = () => { setLink(null); editor.commands.focus(); };

  // `text` is what to insert when nothing is selected.
  const applyLink = (href, text = href) => {
    const chain = editor.chain().focus();
    if (editor.isActive("link")) chain.extendMarkRange("link").setLink({ href });
    else if (editor.state.selection.empty) {
      chain.insertContent({ type: "text", text, marks: [{ type: "link", attrs: { href } }] }).unsetMark("link");
    } else chain.setLink({ href });
    chain.run();
    setLink(null);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setLink(null);
  };

  // Escape closes the link bar only, not the whole notes window.
  const onKeyDown = (e) => {
    if (e.key !== "Escape" || !link) return;
    e.preventDefault();
    e.stopPropagation();
    closeLinkBar();
  };

  let index = 0;
  return (
    <div className={"pkt-rte" + (state.empty && !readOnly ? " pkt-rte--empty" : "")} onKeyDown={onKeyDown}>
      {readOnly ? null : <div className="pkt-rte__bar" role="toolbar" aria-label="Formatting">
        {GROUPS.map((items, g) => (
          <React.Fragment key={g}>
            {g ? <span className="pkt-rte__div" aria-hidden="true" /> : null}
            {items.map((it) => {
              const { on, can } = state.items[index++];
              return (
                <IconButton key={it.id} size="sm" icon={it.icon} label={it.label}
                  title={it.keys ? `${it.label} (${it.keys})` : it.label}
                  active={on} aria-pressed={it.on ? on : undefined} disabled={!can && !on}
                  onMouseDown={keepSelection}
                  onClick={() => (it.run ? it.run(editor.chain().focus()).run() : openLinkBar.current(it.id === "noteLink"))} />
              );
            })}
          </React.Fragment>
        ))}
        <span className="pkt-rte__note">
          {noteActions.map((a) => (
            <IconButton key={a.id} size="sm" icon={a.icon} label={a.label} active={a.on} fill
              onMouseDown={keepSelection} onClick={a.run} />
          ))}
        </span>
      </div>}
      {link?.notes ? (
        <NoteLinkBar notes={link.notes} existing={!!link.target} onPick={(n) => applyLink(noteHref(n.id), displayTitle(n))}
          onOpen={() => openNote.current(link.target)} onRemove={removeLink} onCancel={closeLinkBar} />
      ) : link ? <LinkBar initial={link.url} existing={link.existing} onApply={applyLink} onRemove={removeLink} onCancel={closeLinkBar} /> : null}
      <div className="pkt-rte__scroll">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
