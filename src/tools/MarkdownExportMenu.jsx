// Pocket — Export menu for the Markdown Previewer: downloads, clipboard formats, and the
// export theme (independent of the app theme). Popover follows ThemePicker; DS primitives + tokens.
import React from "react";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { Icon } from "../../Pocket Design System/components/core/Icon.jsx";
import { SegmentedControl } from "../../Pocket Design System/components/forms/SegmentedControl.jsx";
import { Toast } from "../../Pocket Design System/components/surfaces/Toast.jsx";
import { EXPORT_ACTIONS } from "./markdown-export.js";

const GROUPS = [
  { title: "Download", items: [
    { id: "md", icon: "file-text", label: "Markdown", hint: ".md" },
    { id: "html", icon: "file-code", label: "HTML", hint: ".html" },
    { id: "pdf", icon: "printer", label: "PDF", hint: ".pdf" },
    { id: "png", icon: "image", label: "Image", hint: ".png" },
    { id: "docx", icon: "file-type", label: "Word", hint: ".docx" },
  ] },
  { title: "Copy", items: [
    { id: "copy-rich", icon: "clipboard-type", label: "Formatted text", hint: "Word, Docs" },
    { id: "copy-text", icon: "text", label: "Plain text" },
    { id: "copy-md", icon: "copy", label: "Markdown" },
    { id: "copy-html", icon: "code", label: "HTML" },
  ] },
];
const BUSY = { html: "Building HTML…", pdf: "Preparing PDF…", png: "Rendering image…", docx: "Building Word document…" };
const THEME_KEY = "pocket-md-export-theme";

const css = `
.pkt-mdx { position: relative; display: inline-flex; }
.pkt-mdx-pop {
  position: absolute; top: calc(100% + 8px); right: 0; z-index: var(--z-overlay);
  width: 240px; max-width: calc(100vw - 32px); max-height: 70vh; overflow-y: auto; padding: 6px;
  font-family: var(--font-sans); background: var(--surface-raised);
  border: 1px solid var(--border-default); border-radius: var(--radius-lg); box-shadow: var(--shadow-3);
}
.pkt-mdx-label {
  padding: 8px 10px 6px; font-size: var(--text-xs); font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-caps); text-transform: uppercase; color: var(--text-tertiary);
}
.pkt-mdx-theme { display: flex; align-items: center; justify-content: space-between; padding: 4px 4px 6px 10px; font-size: var(--text-sm); color: var(--text-secondary); border-bottom: 1px solid var(--border-subtle); }
.pkt-mdx-item {
  display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px;
  border: none; border-radius: var(--radius-md); background: transparent; cursor: pointer; text-align: left;
  font-family: var(--font-sans); font-size: var(--text-sm); color: var(--text-primary);
}
.pkt-mdx-item:hover, .pkt-mdx-item:focus-visible { background: var(--surface-hover); }
.pkt-mdx-hint { margin-left: auto; font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-mdx-toast { position: fixed; bottom: var(--space-6); left: var(--space-4); right: var(--space-4); display: flex; justify-content: center; z-index: var(--z-toast); pointer-events: none; }
.pkt-mdx-toast--busy .pkt-toast__icon { animation: pkt-mdx-spin 1s linear infinite; }
@keyframes pkt-mdx-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .pkt-mdx-toast--busy .pkt-toast__icon { animation: none; } }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-mdx")) {
  const s = document.createElement("style"); s.id = "pkt-css-mdx"; s.textContent = css;
  document.head.appendChild(s);
}

function savedTheme() {
  try { return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light"; } catch (e) { return "light"; }
}

/** `render` is the previewer's own Markdown → sanitized HTML function. */
export function MarkdownExportMenu({ markdown, render }) {
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState(savedTheme);
  const [busy, setBusy] = React.useState(false);
  const [toast, setToast] = React.useState(null); // { kind, icon?, text, busy?, sticky? }
  const ref = React.useRef(null);
  const popRef = React.useRef(null);
  const menuRef = React.useRef(null);
  const running = React.useRef(false);
  const empty = !markdown.trim();

  const close = (refocus) => {
    setOpen(false);
    if (refocus && ref.current) ref.current.querySelector("button").focus();
  };

  // On narrow screens the toolbar wraps and the button can sit at the left edge.
  React.useLayoutEffect(() => {
    if (!open) return;
    const left = popRef.current.getBoundingClientRect().left;
    if (left < 12) popRef.current.style.right = left - 12 + "px";
  }, [open]);

  React.useEffect(() => {
    if (!open) return undefined;
    const first = menuRef.current && menuRef.current.querySelector('[role="menuitem"]');
    if (first) first.focus({ preventScroll: true });
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) close(false); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  React.useEffect(() => {
    if (!toast || toast.sticky) return undefined;
    const timer = setTimeout(() => setToast(null), toast.kind === "ok" ? 2500 : 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const onMenuKey = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const items = Array.from(menuRef.current.querySelectorAll('[role="menuitem"]'));
    const at = items.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + step + items.length) % items.length;
    e.preventDefault();
    items[next].focus();
  };

  const pickMode = (label) => {
    const next = label === "Dark" ? "dark" : "light";
    setMode(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* not remembered */ }
  };

  const run = async (id) => {
    if (running.current) return;
    running.current = true;
    close(true);
    setBusy(true);
    if (BUSY[id]) setToast({ kind: "neutral", icon: "loader-circle", text: BUSY[id], busy: true, sticky: true });
    try {
      const result = await EXPORT_ACTIONS[id]({
        markdown, mode, html: render(markdown),
        onReady: (warning) => setToast({ kind: "neutral", icon: "printer", sticky: true, text: `Choose "Save as PDF" in the print dialog${warning ? `. ${warning}` : ""}` }),
      });
      setToast(result.message ? { kind: result.warning ? "neutral" : "ok", text: result.message + (result.warning ? `. ${result.warning}.` : "") } : null);
    } catch (e) {
      const verb = id.startsWith("copy") ? "Copy" : "Export";
      setToast({ kind: "danger", icon: "triangle-alert", text: `${verb} failed: ${(e && e.message) || "unknown error"}` });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="pkt-mdx" ref={ref}>
      <Button variant="primary" size="sm" icon="download" disabled={empty || busy}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Export <Icon name="chevron-down" size={13} />
      </Button>
      {open ? (
        <div className="pkt-mdx-pop" ref={popRef}>
          <div className="pkt-mdx-theme">
            <span>Export theme</span>
            <SegmentedControl options={["Light", "Dark"]} value={mode === "dark" ? "Dark" : "Light"} onChange={pickMode} />
          </div>
          <div role="menu" aria-label="Export" ref={menuRef} onKeyDown={onMenuKey}>
            {GROUPS.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                <div className="pkt-mdx-label" aria-hidden="true">{g.title}</div>
                {g.items.map((it) => (
                  <button key={it.id} type="button" role="menuitem" className="pkt-mdx-item" onClick={() => run(it.id)}>
                    <Icon name={it.icon} size={15} style={{ color: "var(--text-secondary)" }} />
                    <span>{it.label}</span>
                    {it.hint ? <span className="pkt-mdx-hint">{it.hint}</span> : null}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {toast ? (
        <div className={"pkt-mdx-toast" + (toast.busy ? " pkt-mdx-toast--busy" : "")}>
          <Toast kind={toast.kind} icon={toast.icon}>{toast.text}</Toast>
        </div>
      ) : null}
    </div>
  );
}
