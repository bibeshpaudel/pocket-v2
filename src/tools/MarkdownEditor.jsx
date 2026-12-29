// Pocket — the Markdown Previewer's editor: formatting toolbar + textarea. The text stays in
// the parent (value / onChange); edits are typed into the textarea with execCommand, so the
// browser's own undo/redo history covers toolbar actions and typing alike.
import React from "react";
import { Textarea } from "../../Pocket Design System/components/forms/Textarea.jsx";
import { Input } from "../../Pocket Design System/components/forms/Input.jsx";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { IconButton } from "../../Pocket Design System/components/core/IconButton.jsx";
import { Icon } from "../../Pocket Design System/components/core/Icon.jsx";
import {
  activeFormats, toggleInline, toggleHeading, toggleList, toggleQuote, insertRule,
  setCodeBlock, removeCodeBlock, insertTable, insertLink, linkAt,
} from "./markdown-format.js";
import { useMarkdownFind, textTop } from "./MarkdownFind.jsx";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";
const SHIFT = isMac ? "⇧" : "Shift+";

// execCommand gets very slow on huge inserts; past this a whole-document replace skips undo.
const UNDOABLE_LIMIT = 100000;

// Button size + gap, and divider width + gap; must match the CSS below.
const ITEM_W = 30, DIVIDER_W = 9, PAD_W = 12;
const TABLE_MAX = 8;

const HEADINGS = [
  { level: 1, icon: "heading-1" }, { level: 2, icon: "heading-2" }, { level: 3, icon: "heading-3" },
  { level: 4, icon: "heading-4" }, { level: 5, icon: "heading-5" }, { level: 6, icon: "heading-6" },
];

const GROUPS = [
  // First, so it never drops into the overflow menu.
  [
    { id: "templates", icon: "layout-template", label: "Templates", popup: true },
    { id: "sync", icon: "arrow-up-down", label: "Sync editor and preview scrolling", toggle: true },
  ],
  [
    { id: "undo", icon: "undo-2", label: "Undo", keys: MOD + "Z" },
    { id: "redo", icon: "redo-2", label: "Redo", keys: MOD + SHIFT + "Z" },
  ],
  [
    { id: "bold", icon: "bold", label: "Bold", keys: MOD + "B", on: "bold" },
    { id: "italic", icon: "italic", label: "Italic", keys: MOD + "I", on: "italic" },
    { id: "strike", icon: "strikethrough", label: "Strikethrough", keys: MOD + SHIFT + "X", on: "strike" },
    { id: "code", icon: "code", label: "Inline code", on: "code" },
  ],
  [{ id: "heading", icon: "heading", label: "Heading", popup: true }],
  [
    { id: "ul", icon: "list", label: "Unordered list", on: "ul" },
    { id: "ol", icon: "list-ordered", label: "Ordered list", on: "ol" },
    { id: "task", icon: "list-todo", label: "Task list", on: "task" },
  ],
  [
    { id: "link", icon: "link", label: "Insert link", keys: MOD + "K", on: "link", popup: true },
    { id: "edit-link", icon: "pencil", label: "Edit link", popup: true },
    { id: "image", icon: "image", label: "Insert image", on: "image", popup: true },
  ],
  [
    { id: "quote", icon: "text-quote", label: "Blockquote", on: "quote" },
    { id: "codeblock", icon: "square-code", label: "Code block", keys: MOD + SHIFT + "K", on: "codeblock", popup: true },
    { id: "rule", icon: "minus", label: "Horizontal rule" },
    { id: "table", icon: "table", label: "Table", popup: true },
  ],
];
const ITEMS = GROUPS.flatMap((items, group) => items.map((it) => ({ ...it, group })));

const css = `
.pkt-mdt {
  flex: none; display: flex; align-items: center; gap: 2px; overflow: hidden;
  padding: 4px 6px; border-bottom: 1px solid var(--border-subtle);
}
.pkt-mdt > * { flex: none; }
.pkt-mdt-div { width: 1px; height: 18px; margin: 0 3px; background: var(--border-default); }
.pkt-mdt-pop {
  position: fixed; z-index: var(--z-overlay); overflow-y: auto; padding: 6px;
  font-family: var(--font-sans); background: var(--surface-raised);
  border: 1px solid var(--border-default); border-radius: var(--radius-lg); box-shadow: var(--shadow-3);
}
.pkt-mdt-item {
  display: flex; align-items: center; gap: 10px; width: 100%; min-width: 200px; padding: 7px 10px;
  border: none; border-radius: var(--radius-md); background: transparent; cursor: pointer; text-align: left;
  font-family: var(--font-sans); font-size: var(--text-sm); color: var(--text-primary);
}
.pkt-mdt-item:hover:not(:disabled), .pkt-mdt-item:focus-visible { background: var(--surface-hover); }
.pkt-mdt-item:disabled { opacity: 0.45; cursor: default; }
.pkt-mdt-item[aria-checked="true"] { background: var(--accent-soft); }
.pkt-mdt-keys { margin-left: auto; font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-mdt-form { display: flex; flex-direction: column; gap: 10px; width: 280px; max-width: calc(100vw - 32px); padding: 6px; }
.pkt-mdt-row { display: flex; justify-content: flex-end; gap: 6px; }
.pkt-mdt-grid { display: grid; grid-template-columns: repeat(${TABLE_MAX}, 20px); gap: 3px; padding: 4px; }
.pkt-mdt-cell {
  width: 20px; height: 20px; padding: 0; cursor: pointer; border-radius: var(--radius-sm);
  background: var(--surface-sunken); border: 1px solid var(--border-default);
}
.pkt-mdt-cell--on { background: var(--accent-soft); border-color: var(--accent); }
.pkt-mdt-size { padding: 4px; text-align: center; font-size: var(--text-xs); color: var(--text-secondary); }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-mdt")) {
  const s = document.createElement("style"); s.id = "pkt-css-mdt"; s.textContent = css;
  document.head.appendChild(s);
}

// Keep the textarea's selection when a toolbar control is pressed.
const keepSelection = (e) => e.preventDefault();

// How many leading items fit in `width`; the rest go to the overflow menu.
function fitCount(width) {
  if (!width) return ITEMS.length;
  const size = (n) => n * ITEM_W + (n ? ITEMS[n - 1].group * DIVIDER_W : 0) + PAD_W;
  if (size(ITEMS.length) <= width) return ITEMS.length;
  let n = 0;
  while (n < ITEMS.length && size(n + 1) + ITEM_W <= width) n++;
  return n;
}

// Arrow-key movement between the buttons of a menu.
function onMenuKey(e) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const items = Array.from(e.currentTarget.querySelectorAll("button:not(:disabled)"));
  e.preventDefault();
  items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
}

// Fixed-position, so the panel's overflow:hidden can't clip it.
function Popover({ anchor, label, onClose, children }) {
  const ref = React.useRef(null);

  React.useLayoutEffect(() => {
    const place = () => {
      if (!anchor.isConnected) return;
      const a = anchor.getBoundingClientRect();
      const pop = ref.current;
      pop.style.left = Math.max(8, Math.min(a.left, window.innerWidth - pop.offsetWidth - 8)) + "px";
      pop.style.top = a.bottom + 4 + "px";
      pop.style.maxHeight = Math.max(120, window.innerHeight - a.bottom - 12) + "px";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  });

  React.useEffect(() => {
    const onDown = (e) => { if (!ref.current.contains(e.target) && !anchor.contains(e.target)) onClose(false); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(true); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  return <div className="pkt-mdt-pop" role="dialog" aria-label={label} ref={ref}>{children}</div>;
}

function MenuItem({ icon, label, keys, ...rest }) {
  return (
    <button type="button" className="pkt-mdt-item" onMouseDown={keepSelection} {...rest}>
      <Icon name={icon} size={15} style={{ color: "var(--text-secondary)" }} />
      <span>{label}</span>
      {keys ? <span className="pkt-mdt-keys">{keys}</span> : null}
    </button>
  );
}

function LinkForm({ image, initial, editing, onSubmit, onCancel }) {
  const [fields, setFields] = React.useState(initial);
  const set = (key) => (e) => setFields({ ...fields, [key]: e.target.value });
  const ready = fields.url.trim();
  return (
    <form className="pkt-mdt-form" onSubmit={(e) => { e.preventDefault(); if (ready) onSubmit(fields); }}>
      <Input label="URL" mono value={fields.url} onChange={set("url")} placeholder="https://" autoFocus />
      <Input label={image ? "Alt text" : "Link text"} value={fields.text} onChange={set("text")} />
      <Input label="Title (optional)" value={fields.title} onChange={set("title")} />
      <div className="pkt-mdt-row">
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" disabled={!ready}>{editing ? "Update" : "Insert"}</Button>
      </div>
    </form>
  );
}

function CodeForm({ initial, editing, languages, onSubmit, onRemove, onCancel }) {
  const [lang, setLang] = React.useState(initial);
  return (
    <form className="pkt-mdt-form" onSubmit={(e) => { e.preventDefault(); onSubmit(lang); }}>
      <Input label="Language (optional)" mono list="pkt-mdt-langs" value={lang}
        onChange={(e) => setLang(e.target.value)} placeholder="js, python, sql…" autoFocus />
      <datalist id="pkt-mdt-langs">{languages.map((l) => <option key={l} value={l} />)}</datalist>
      <div className="pkt-mdt-row">
        {editing ? <Button variant="ghost" size="sm" onClick={onRemove}>Remove block</Button>
          : <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" size="sm">{editing ? "Update" : "Insert"}</Button>
      </div>
    </form>
  );
}

function TablePicker({ onPick }) {
  const [size, setSize] = React.useState([3, 2]);
  const ref = React.useRef(null);
  const [cols, rows] = size;
  const cell = (c, r) => ref.current.children[(r - 1) * TABLE_MAX + c - 1];
  React.useEffect(() => { cell(3, 2).focus(); }, []);
  const onKeyDown = (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    cell(...size.map((n, i) => Math.min(TABLE_MAX, Math.max(1, n + step[i])))).focus();
  };
  const cells = [];
  for (let r = 1; r <= TABLE_MAX; r++) {
    for (let c = 1; c <= TABLE_MAX; c++) {
      cells.push(
        <button key={r + "-" + c} type="button" tabIndex={c === cols && r === rows ? 0 : -1}
          className={"pkt-mdt-cell" + (c <= cols && r <= rows ? " pkt-mdt-cell--on" : "")}
          aria-label={`${c} columns by ${r} rows`}
          onMouseEnter={() => setSize([c, r])} onFocus={() => setSize([c, r])} onClick={() => onPick(c, r)} />
      );
    }
  }
  return (
    <div>
      <div className="pkt-mdt-grid" ref={ref} onKeyDown={onKeyDown}>{cells}</div>
      <div className="pkt-mdt-size" aria-live="polite">{cols} × {rows} + header row</div>
    </div>
  );
}

/** `ref.current.replace(text)` swaps the whole document (undoable where practical);
    `ref.current.edit(edit)` applies one formatting-engine edit; `ref.current.goToLine(n, focus)`
    moves the cursor to the end of a line; `ref.current.find()` opens Find and Replace. */
export const MarkdownEditor = React.forwardRef(function MarkdownEditor(
  { value, onChange, onTemplates, syncScroll, onSyncScroll, languages, placeholder, style }, ref
) {
  const rootRef = React.useRef(null);
  const barRef = React.useRef(null);
  const [width, setWidth] = React.useState(0);
  const [selection, setSelection] = React.useState(null);
  const [pop, setPop] = React.useState(null); // { kind, anchor, value, start, end, link? }
  const [epoch, setEpoch] = React.useState(0); // remounts the textarea to drop stale history

  const area = () => rootRef.current.querySelector("textarea");

  React.useLayoutEffect(() => {
    const bar = barRef.current;
    setWidth(bar.clientWidth);
    const observer = new ResizeObserver(() => setWidth(bar.clientWidth));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const track = () => {
    const el = area();
    const start = el.selectionStart, end = el.selectionEnd;
    setSelection((s) => (s && s.start === start && s.end === end ? s : { start, end }));
  };

  const apply = (edit) => {
    const el = area();
    el.focus({ preventScroll: true });
    el.setSelectionRange(edit.from, edit.to);
    if (el.value.slice(edit.from, edit.to) !== edit.insert) {
      const typed = edit.insert ? document.execCommand("insertText", false, edit.insert) : document.execCommand("delete");
      if (!typed) {
        el.setRangeText(edit.insert, edit.from, edit.to, "end");
        onChange(el.value);
      }
    }
    el.setSelectionRange(edit.start, edit.end);
    track();
  };

  // Offsets refer to the textarea's text, which always uses "\n".
  const text = React.useMemo(() => value.replace(/\r\n?/g, "\n"), [value]);
  const find = useMarkdownFind({ text, area, apply, onChange });

  React.useImperativeHandle(ref, () => ({
    find() {
      setPop(null);
      find.show();
    },
    edit(edit) {
      const el = area();
      setPop(null);
      // execCommand freezes on very long inserts (see MarkdownFind), at the cost of undo.
      if (edit.insert.split("\n").length > 400) {
        el.setRangeText(edit.insert, edit.from, edit.to);
        onChange(el.value);
      } else apply(edit);
      el.scrollTop = textTop(el, edit.start);
    },
    goToLine(line, focus) {
      const el = area();
      const lines = el.value.split("\n").slice(0, line + 1);
      if (!el.offsetParent || lines.length <= line) return;
      const end = lines.join("\n").length;
      if (focus) el.focus({ preventScroll: true });
      el.setSelectionRange(end, end);
      el.scrollTop = textTop(el, end - lines[line].length);
      track();
    },
    replace(text) {
      const el = area();
      const next = text.replace(/\r\n?/g, "\n");
      setPop(null);
      // Hidden textareas can't take execCommand.
      if (el.offsetParent && el.value.length + next.length <= UNDOABLE_LIMIT) {
        apply({ from: 0, to: el.value.length, insert: next, start: 0, end: 0 });
        el.scrollTop = 0;
      } else {
        onChange(text);
        setSelection(null);
        setEpoch((n) => n + 1);
      }
    },
  }));

  const formats = React.useMemo(
    () => (selection && selection.end <= text.length ? activeFormats(text, selection.start, selection.end) : {}),
    [text, selection]
  );

  // A dialog holds offsets into the text it opened on.
  React.useEffect(() => { if (pop && pop.value !== text) setPop(null); }, [text, pop]);

  const closePop = React.useCallback((refocus) => {
    setPop(null);
    if (refocus) area().focus({ preventScroll: true });
  }, []);

  const open = (kind, anchor) => {
    const el = area();
    const { selectionStart: start, selectionEnd: end, value: v } = el;
    setPop({
      kind, start, end, value: v,
      anchor: anchor || barRef.current,
      link: linkAt(v, start, end),
    });
  };

  const run = (id, anchor, arg) => {
    const el = area();
    const { selectionStart: s, selectionEnd: e, value: v } = el;
    if (id === "templates") {
      setPop(null);
      onTemplates();
      return;
    }
    if (id === "sync") {
      setPop(null);
      onSyncScroll(!syncScroll);
      return;
    }
    if (id === "undo" || id === "redo") {
      setPop(null);
      el.focus({ preventScroll: true });
      if (!find.history(id)) document.execCommand(id);
      track();
      return;
    }
    if (id === "link" || id === "edit-link" || id === "image" || id === "codeblock" || id === "table" || id === "heading" || id === "more") {
      if (pop && pop.kind === id) closePop(true);
      else open(id, anchor);
      return;
    }
    setPop(null);
    if (id === "level") apply(toggleHeading(v, s, e, arg));
    else if (id === "ul" || id === "ol" || id === "task") apply(toggleList(v, s, e, id));
    else if (id === "quote") apply(toggleQuote(v, s, e));
    else if (id === "rule") apply(insertRule(v, s, e));
    else apply(toggleInline(v, s, e, id));
  };

  const onKeyDown = (e) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (!mod || e.altKey || e.nativeEvent.isComposing) return;
    const key = e.key.toLowerCase();
    const id = e.shiftKey ? { x: "strike", k: "codeblock", z: "redo" }[key] : { b: "bold", i: "italic", k: "link" }[key];
    if (!id) return; // undo stays native
    e.preventDefault();
    e.stopPropagation(); // Ctrl+K would otherwise also open the command palette
    run(id, barRef.current.querySelector(`[data-id="${id}"]`));
  };

  // Keys that reach the editor from the textarea, toolbar or find panel.
  const onRootKeyDown = (e) => {
    if (e.key === "Escape" && find.isOpen) { e.preventDefault(); find.hide(); return; }
    const key = e.key.toLowerCase();
    if (!(isMac ? e.metaKey : e.ctrlKey) || e.altKey || e.target.tagName === "INPUT") return;
    const dir = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : null;
    if (dir && find.history(dir)) e.preventDefault();
  };

  const isOn = (it) => (it.id === "sync" ? syncScroll : it.id === "heading" ? !!formats.heading : it.on ? !!formats[it.on] : false);
  const isDisabled = (it) => it.id === "edit-link" && !formats.link && !formats.image;
  const title = (it) => (it.keys ? `${it.label} (${it.keys})` : it.label);

  const shown = fitCount(width);
  const hidden = ITEMS.slice(shown);

  const linkForm = () => {
    const { kind, link, value: v, start, end } = pop;
    const image = kind === "image" ? true : kind === "edit-link" ? !!(link && link.image) : false;
    // Only edit the link under the cursor if it is the kind being asked for.
    const current = link && link.image === image ? link : null;
    const picked = v.slice(start, end);
    const isUrl = /^(https?:\/\/|mailto:)\S+$/.test(picked.trim());
    const initial = current
      ? { url: current.url, text: current.text, title: current.title }
      : { url: isUrl ? picked.trim() : "", text: isUrl ? "" : picked, title: "" };
    const submit = (fields) => {
      setPop(null);
      apply(insertLink(current ? current.from : start, current ? current.to : end,
        { ...fields, image, text: fields.text || (image ? "" : fields.url.trim()) }));
    };
    return <LinkForm key={kind} image={image} initial={initial} editing={!!current} onSubmit={submit} onCancel={() => closePop(true)} />;
  };

  const popup = () => {
    const { kind, value: v, start, end, anchor } = pop;
    if (kind === "link" || kind === "edit-link" || kind === "image") return linkForm();
    if (kind === "codeblock") {
      const inside = formats.codeblock;
      return (
        <CodeForm initial={inside ? inside.lang : ""} editing={!!inside} languages={languages}
          onSubmit={(lang) => { setPop(null); apply(setCodeBlock(v, start, end, lang)); }}
          onRemove={() => { setPop(null); apply(removeCodeBlock(v, start, end)); }}
          onCancel={() => closePop(true)} />
      );
    }
    if (kind === "table") {
      return <TablePicker onPick={(cols, rows) => { setPop(null); apply(insertTable(v, start, end, cols, rows)); }} />;
    }
    if (kind === "heading") {
      return (
        <div role="menu" onKeyDown={onMenuKey}>
          {HEADINGS.map((h) => (
            <MenuItem key={h.level} role="menuitemradio" aria-checked={formats.heading === h.level}
              icon={h.icon} label={"Heading " + h.level} autoFocus={h.level === 1}
              onClick={() => run("level", null, h.level)} />
          ))}
        </div>
      );
    }
    // Overflow menu. Dialogs opened from here stay anchored to the "more" button.
    return (
      <div role="menu" onKeyDown={onMenuKey}>
        {hidden.flatMap((it) => (it.id === "heading"
          ? HEADINGS.map((h) => (
            <MenuItem key={h.level} role="menuitemradio" aria-checked={formats.heading === h.level}
              icon={h.icon} label={"Heading " + h.level} onClick={() => run("level", null, h.level)} />
          ))
          : [<MenuItem key={it.id} role={it.on || it.toggle ? "menuitemcheckbox" : "menuitem"} aria-checked={it.on || it.toggle ? isOn(it) : undefined}
              icon={it.icon} label={it.label} keys={it.keys} disabled={isDisabled(it)}
              onClick={() => run(it.id, anchor)} />]))}
      </div>
    );
  };

  return (
    <div ref={rootRef} style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, ...style }}
      onKeyDown={onRootKeyDown}>
      <div className="pkt-mdt" role="toolbar" aria-label="Formatting" ref={barRef}>
        {ITEMS.slice(0, shown).map((it, i) => (
          <React.Fragment key={it.id}>
            {i && ITEMS[i - 1].group !== it.group ? <span className="pkt-mdt-div" aria-hidden="true" /> : null}
            <IconButton size="sm" data-id={it.id} label={it.label} title={title(it)}
              icon={it.id === "heading" && formats.heading ? HEADINGS[formats.heading - 1].icon : it.icon}
              active={isOn(it)} aria-pressed={it.on || it.toggle ? isOn(it) : undefined}
              aria-haspopup={it.popup ? "dialog" : undefined} disabled={isDisabled(it)}
              onMouseDown={keepSelection} onClick={(e) => run(it.id, e.currentTarget)} />
          </React.Fragment>
        ))}
        {hidden.length ? (
          <IconButton size="sm" data-id="more" icon="ellipsis" label="More formatting" aria-haspopup="menu"
            onMouseDown={keepSelection} onClick={(e) => run("more", e.currentTarget)} />
        ) : null}
      </div>
      {find.panel}
      <div style={{ position: "relative", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        {find.marks}
        <Textarea key={epoch} bare value={value} placeholder={placeholder} aria-label="Markdown source"
          onChange={(e) => { onChange(e.target.value); track(); find.edited(); }}
          onSelect={track} onKeyDown={onKeyDown}
          onMouseUp={(e) => find.moveTo(e.currentTarget.selectionStart)}
          onKeyUp={(e) => { if (e.key.startsWith("Arrow")) find.moveTo(e.currentTarget.selectionStart); }}
          style={{ position: "relative", flex: 1, padding: "12px 14px", minHeight: 0 }} />
      </div>
      {pop ? (
        <Popover anchor={pop.anchor} label={pop.kind === "more" ? "More formatting" : "Formatting options"} onClose={closePop}>
          {popup()}
        </Popover>
      ) : null}
    </div>
  );
});
