// Pocket — template picker for the Markdown Previewer. A native modal <dialog> (focus trap, Esc
// and an inert page behind it). It only chooses text; the editor does the inserting.
import React from "react";
import { Input } from "../../Pocket Design System/components/forms/Input.jsx";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { IconButton } from "../../Pocket Design System/components/core/IconButton.jsx";
import { Icon } from "../../Pocket Design System/components/core/Icon.jsx";
import { EmptyState } from "../../Pocket Design System/components/surfaces/EmptyState.jsx";
import { TEMPLATE_CATEGORIES, searchTemplates } from "./markdown-templates.js";

const css = `
.pkt-mdtp {
  width: min(760px, calc(100vw - 24px)); height: min(640px, calc(100dvh - 32px));
  max-width: none; max-height: none; padding: 0; overflow: hidden;
  font-family: var(--font-sans); color: var(--text-primary); background: var(--surface-raised);
  border: 1px solid var(--border-default); border-radius: var(--radius-xl); box-shadow: var(--shadow-3);
}
.pkt-mdtp[open] { display: flex; flex-direction: column; }
.pkt-mdtp::backdrop { background: rgba(0,0,0,0.42); }
.pkt-mdtp-head, .pkt-mdtp-foot { flex: none; display: flex; align-items: center; gap: var(--space-3); padding: 12px 14px; }
.pkt-mdtp-head { justify-content: space-between; font-weight: var(--weight-semibold); }
.pkt-mdtp-foot { justify-content: space-between; flex-wrap: wrap; border-top: 1px solid var(--border-subtle); }
.pkt-mdtp-search { flex: none; padding: 0 14px 12px; border-bottom: 1px solid var(--border-subtle); }
.pkt-mdtp-list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 14px 14px; }
.pkt-mdtp-group {
  margin: 0; padding: 12px 0 8px; font-size: var(--text-xs); font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-caps); text-transform: uppercase; color: var(--text-tertiary);
}
.pkt-mdtp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 8px; }
.pkt-mdtp-card {
  display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; cursor: pointer; text-align: left;
  font-family: var(--font-sans); color: var(--text-primary); background: var(--surface-raised);
  border: 1px solid var(--border-subtle); border-radius: var(--radius-lg);
}
.pkt-mdtp-card:hover, .pkt-mdtp-card:focus-visible { background: var(--surface-hover); border-color: var(--border-strong); }
.pkt-mdtp-icon {
  flex: none; display: grid; place-items: center; width: 30px; height: 30px;
  border-radius: var(--radius-md); background: var(--accent-soft); color: var(--text-accent);
}
.pkt-mdtp-name { display: block; font-size: var(--text-sm); font-weight: var(--weight-semibold); }
.pkt-mdtp-desc { display: block; margin-top: 2px; font-size: var(--text-xs); color: var(--text-secondary); }
.pkt-mdtp-confirm { flex: 1; overflow-y: auto; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: var(--space-4); padding: var(--space-6); text-align: center; }
.pkt-mdtp-confirm p { margin: 0; max-width: 42ch; font-size: var(--text-sm); color: var(--text-secondary); }
.pkt-mdtp-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-mdtp")) {
  const s = document.createElement("style"); s.id = "pkt-css-mdtp"; s.textContent = css;
  document.head.appendChild(s);
}

const BLANK = { name: "Blank document", content: "" };

/** `onInsert(text)` is called after the dialog has closed, so the editor can take focus.
    `hasContent` asks for confirmation before anything is replaced. */
export function MarkdownTemplates({ hasContent, onInsert, onClose }) {
  const ref = React.useRef(null);
  const [query, setQuery] = React.useState("");
  const [pending, setPending] = React.useState(null); // chosen, awaiting confirmation
  const found = searchTemplates(query);

  React.useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector("input").focus();
  }, []);

  const insert = (choice) => {
    ref.current.close(); // the editor is inert while the dialog is open
    onInsert(choice.content);
  };
  const choose = (choice) => (hasContent ? setPending(choice) : insert(choice));

  // Keep shortcuts away from the page behind; Ctrl/⌘+K would open the command palette over us.
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === "k") e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <dialog ref={ref} className="pkt-mdtp" aria-label="Markdown templates" onClose={onClose} onKeyDown={onKeyDown}
      onMouseDown={(e) => { if (e.target === e.currentTarget) ref.current.close(); }}>
      <div className="pkt-mdtp-head">
        <span>Templates</span>
        <IconButton icon="x" label="Close" size="sm" onClick={() => ref.current.close()} />
      </div>

      {pending ? (
        <div className="pkt-mdtp-confirm" role="alert">
          <Icon name="triangle-alert" size={24} style={{ color: "var(--text-accent)" }} />
          <strong>Replace the current document?</strong>
          <p>The text in the editor will be replaced with “{pending.name}”.</p>
          <div className="pkt-mdtp-actions">
            <Button variant="secondary" size="sm" autoFocus onClick={() => setPending(null)}>Keep my text</Button>
            <Button variant="danger" size="sm" onClick={() => insert(pending)}>Replace</Button>
          </div>
        </div>
      ) : null}

      {/* Hidden, not unmounted, so the search survives "Keep my text". */}
      <div style={{ display: pending ? "none" : "contents" }}>
        <div className="pkt-mdtp-search">
          <Input aria-label="Search templates" placeholder="Search templates…" value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && query.trim() && found.length) { e.preventDefault(); choose(found[0]); } }} />
        </div>
        <div className="pkt-mdtp-list">
          {found.length ? TEMPLATE_CATEGORIES.map((category) => {
            const items = found.filter((t) => t.category === category);
            return items.length ? (
              <section key={category}>
                <h3 className="pkt-mdtp-group">{category}</h3>
                <div className="pkt-mdtp-grid">
                  {items.map((t) => (
                    <button key={t.id} type="button" className="pkt-mdtp-card" onClick={() => choose(t)}>
                      <span className="pkt-mdtp-icon"><Icon name={t.icon} size={15} /></span>
                      <span>
                        <span className="pkt-mdtp-name">{t.name}</span>
                        <span className="pkt-mdtp-desc">{t.description}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null;
          }) : <EmptyState icon="search" title="No matching templates" hint="Try another word." />}
        </div>
        <div className="pkt-mdtp-foot">
          <Button variant="secondary" size="sm" icon="file-plus" onClick={() => choose(BLANK)}>Blank document</Button>
          <Button variant="ghost" size="sm" onClick={() => ref.current.close()}>Cancel</Button>
        </div>
      </div>
    </dialog>
  );
}
