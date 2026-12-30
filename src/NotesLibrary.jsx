// Pocket Notes — organizing UI used by the notes window (Notes.jsx): the folders-and-tags
// navigation, the context menu, and the folder/tags row above the editor. The rules (names,
// duplicates, what deleting does) live in notes-library.js.
import React from "react";
import { createPortal, flushSync } from "react-dom";
import { Icon } from "../Pocket Design System/components/core/Icon.jsx";
import { IconButton } from "../Pocket Design System/components/core/IconButton.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { Badge } from "../Pocket Design System/components/core/Badge.jsx";
import { Input } from "../Pocket Design System/components/forms/Input.jsx";
import { Select } from "../Pocket Design System/components/forms/Select.jsx";
import { NAME_MAX, cleanTagName, countNotes, findTag, folderNameError, nameKey } from "./notes-library.js";

const css = `
.pkt-notes-menu {
  position: fixed; z-index: calc(var(--z-modal, 1000) + 1); box-sizing: border-box;
  width: 220px; max-width: calc(100vw - 2 * var(--space-2)); max-height: calc(100vh - 2 * var(--space-2));
  overflow-y: auto; padding: var(--space-1); outline: none; font-family: var(--font-sans);
  background: var(--surface-raised); border: 1px solid var(--border-default);
  border-radius: var(--radius-lg); box-shadow: var(--shadow-3);
}
.pkt-notes-menu__label { padding: var(--space-2) var(--space-2) var(--space-1); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--text-tertiary); }
.pkt-notes-menu__group { max-height: 180px; overflow-y: auto; }
.pkt-notes-menu__sep { height: 1px; margin: var(--space-1); background: var(--border-subtle); }
.pkt-notes-menu__item {
  display: flex; align-items: center; gap: var(--space-2); width: 100%; padding: var(--space-2);
  border: none; border-radius: var(--radius-md); background: transparent; cursor: pointer; text-align: left;
  font-family: var(--font-sans); font-size: var(--text-sm); color: var(--text-primary);
}
.pkt-notes-menu__item:hover, .pkt-notes-menu__item:focus { background: var(--surface-hover); outline: none; }
.pkt-notes-menu__item--danger { color: var(--danger); }
.pkt-notes-menu__text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.pkt-notes-nav { flex: none; box-sizing: border-box; width: 190px; min-height: 0; display: flex; flex-direction: column; border-right: 1px solid var(--border-subtle); }
.pkt-notes-nav__toggle { display: none; }
.pkt-notes-nav__body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: var(--space-2); }
.pkt-notes-nav__head { display: flex; align-items: center; justify-content: space-between; min-height: 28px; margin-top: var(--space-3); padding-left: var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--text-tertiary); }
.pkt-notes-nav__row { display: flex; align-items: center; border-radius: var(--radius-md); }
.pkt-notes-nav__row:hover, .pkt-notes-nav__row--on { background: var(--surface-hover); }
.pkt-notes-nav__item {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-2); min-height: 30px; padding: 0 var(--space-2);
  border: none; border-radius: var(--radius-md); background: transparent; cursor: pointer; text-align: left;
  font-family: var(--font-sans); font-size: var(--text-sm); color: var(--text-secondary);
}
.pkt-notes-nav__row--on .pkt-notes-nav__item { color: var(--text-primary); font-weight: var(--weight-semibold); }
.pkt-notes-nav__row--on .pkt-notes-nav__item > svg { color: var(--text-accent); }
.pkt-notes-nav__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pkt-notes-nav__count { flex: none; font-size: var(--text-xs); font-weight: var(--weight-regular); color: var(--text-tertiary); }
.pkt-notes-nav__more { flex: none; width: 28px; height: 28px; opacity: 0; }
.pkt-notes-nav__row:hover .pkt-notes-nav__more, .pkt-notes-nav__row:focus-within .pkt-notes-nav__more { opacity: 1; }
@media (hover: none) { .pkt-notes-nav__more { opacity: 1; } }
.pkt-notes-nav__form { padding: var(--space-1) 0; }
.pkt-notes-nav__note { padding: var(--space-1) var(--space-2); font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-notes-nav__note--error { color: var(--danger); }
.pkt-notes-nav__confirm { margin: var(--space-1) 0; padding: var(--space-2); border: 1px solid var(--border-default); border-radius: var(--radius-md); background: var(--surface-raised); font-size: var(--text-xs); color: var(--text-secondary); overflow-wrap: anywhere; }
.pkt-notes-nav__confirm strong { display: block; color: var(--text-primary); }
.pkt-notes-nav__actions { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-top: var(--space-2); }

.pkt-notes-org { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); max-height: 84px; overflow-y: auto; }
.pkt-notes-org .pkt-select { max-width: 200px; text-overflow: ellipsis; }
.pkt-notes-tag { display: inline-flex; align-items: center; gap: var(--space-1); }
.pkt-notes-tag button { display: inline-flex; padding: 2px; border: none; border-radius: var(--radius-sm); background: transparent; color: inherit; cursor: pointer; opacity: 0.7; }
.pkt-notes-tag button:hover, .pkt-notes-tag button:focus-visible { opacity: 1; }
.pkt-notes-org__status { font-size: var(--text-xs); color: var(--text-tertiary); }

/* No room for a third column: the navigation becomes a disclosure above the search field. */
@media (max-width: 1100px) {
  .pkt-notes-nav { width: 100%; max-height: 50%; border-right: none; border-bottom: 1px solid var(--border-subtle); }
  .pkt-notes-nav__toggle {
    flex: none; display: flex; align-items: center; gap: var(--space-2); width: 100%; min-height: 36px; padding: 0 var(--space-3);
    border: none; background: transparent; cursor: pointer; text-align: left;
    font-family: var(--font-sans); font-size: var(--text-sm); font-weight: var(--weight-semibold); color: var(--text-primary);
  }
  .pkt-notes-nav__toggle:hover { background: var(--surface-hover); }
  .pkt-notes-nav__toggle:focus-visible { outline-offset: -2px; }
  .pkt-notes-nav__body { padding-top: 0; }
  .pkt-notes-nav__body--closed { display: none; }
}
/* 16px stops iOS from zooming the page when a field is focused. */
@media (max-width: 640px) { .pkt-notes-nav .pkt-input, .pkt-notes-org .pkt-input, .pkt-notes-org .pkt-select { font-size: 16px; } }
@media (max-height: 500px) { .pkt-notes-org { flex-wrap: nowrap; overflow-x: auto; } .pkt-notes-org > * { flex: none; } }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-notes-library")) {
  const s = document.createElement("style"); s.id = "pkt-css-notes-library"; s.textContent = css;
  document.head.appendChild(s);
}

const plural = (n) => n + (n === 1 ? " note" : " notes");

/** Where a menu opens: at the pointer for a right-click, under the button for a click. */
export function menuPosition(e) {
  const trigger = e.currentTarget;
  if (e.type === "contextmenu" && (e.clientX || e.clientY)) return { x: e.clientX, y: e.clientY, trigger };
  const box = trigger.getBoundingClientRect();
  return { x: box.left, y: box.bottom, trigger };
}

/** `at` is a menuPosition(). `items` are { label, icon, run, danger, checked }, "---" for a
    separator, or { group, items } for a titled list to choose one from. */
export function NotesMenu({ at, label, items, onClose }) {
  const ref = React.useRef(null);

  React.useLayoutEffect(() => {
    const menu = ref.current;
    const fit = (pos, size, room) => Math.max(8, Math.min(pos, room - size - 8)) + "px";
    menu.style.left = fit(at.x, menu.offsetWidth, window.innerWidth);
    menu.style.top = fit(at.y, menu.offsetHeight, window.innerHeight);
    menu.querySelector("button").focus({ preventScroll: true });
  }, [at]);

  // Runs before every other handler, so Escape closes the menu and not the notes window.
  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
      at.trigger.focus();
    };
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [at, onClose]);

  const onKeyDown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const all = [...ref.current.querySelectorAll("button")];
    const i = all.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : i < 0 ? 0 : (i + step + all.length) % all.length;
    all[next].focus();
  };

  // The action may move the trigger in the list or put focus somewhere itself.
  const pick = (item) => {
    flushSync(() => { onClose(); item.run(); });
    if (document.activeElement === document.body && at.trigger.isConnected) at.trigger.focus({ preventScroll: true });
  };

  const button = (item) => (
    <button key={item.id || item.label} type="button" className={"pkt-notes-menu__item" + (item.danger ? " pkt-notes-menu__item--danger" : "")}
      role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} onClick={() => pick(item)}>
      <Icon name={item.icon} size={14} />
      <span className="pkt-notes-menu__text">{item.label}</span>
      {item.checked ? <Icon name="check" size={14} style={{ color: "var(--text-accent)" }} /> : null}
    </button>
  );

  return createPortal(
    <div ref={ref} className="pkt-notes-menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) onClose(); }}>
      {items.map((it, i) => (it === "---" ? <div key={i} className="pkt-notes-menu__sep" role="separator" />
        : it.group ? (
          <div key={i} role="group" aria-label={it.group}>
            <div className="pkt-notes-menu__label" aria-hidden="true">{it.group}</div>
            <div className="pkt-notes-menu__group">{it.items.map(button)}</div>
          </div>
        ) : button(it)))}
    </div>,
    document.body
  );
}

// Enter saves and Escape cancels. Leaving the field saves a usable name and drops any other.
function FolderNameField({ folders, folder, onSave, onDone }) {
  const [name, setName] = React.useState(folder ? folder.name : "");
  const [error, setError] = React.useState("");
  const done = React.useRef(false);
  const finish = (save) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(name);
    onDone();
  };
  const submit = (e) => {
    e.preventDefault();
    const problem = folderNameError(folders, name, folder?.id);
    if (problem) setError(problem);
    else finish(true);
  };
  return (
    <form className="pkt-notes-nav__form" onSubmit={submit}>
      <Input aria-label={folder ? "Rename folder" : "New folder name"} aria-invalid={!!error} placeholder="Folder name" autoFocus
        maxLength={NAME_MAX * 2} autoComplete="off" value={name}
        onFocus={(e) => e.target.select()}
        onChange={(e) => { setName(e.target.value); setError(""); }}
        onBlur={() => finish(!folderNameError(folders, name, folder?.id))}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          if (!e.nativeEvent.isComposing) finish(false);
        }} />
      {error ? <div className="pkt-notes-nav__note pkt-notes-nav__note--error" role="alert">{error}</div> : null}
    </form>
  );
}

function NavItem({ icon, name, count, on, onClick, onMenu }) {
  const open = onMenu && ((e) => { e.preventDefault(); onMenu(menuPosition(e)); });
  return (
    <div className={"pkt-notes-nav__row" + (on ? " pkt-notes-nav__row--on" : "")}>
      <button type="button" className="pkt-notes-nav__item" aria-pressed={on} title={name} onClick={onClick} onContextMenu={open}>
        <Icon name={icon} size={14} />
        <span className="pkt-notes-nav__name">{name}</span>
        <span className="pkt-notes-nav__count" aria-label={plural(count)}>{count}</span>
      </button>
      <span className="pkt-notes-nav__more">
        {open ? <IconButton icon="ellipsis" label={`Actions for ${name}`} size="sm" aria-haspopup="menu" onClick={open} /> : null}
      </span>
    </div>
  );
}

export function Confirm({ title, text, action = "Delete", onConfirm, onCancel }) {
  return (
    <div className="pkt-notes-nav__confirm" role="alertdialog" aria-label={title}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <strong>{title}</strong>
      {text}
      <div className="pkt-notes-nav__actions">
        <Button variant="secondary" size="sm" autoFocus onClick={onCancel}>Cancel</Button>
        <Button variant="danger" size="sm" onClick={onConfirm}>{action}</Button>
      </div>
    </div>
  );
}

/** `filter` is { view, tag }. `actions` has createFolder(name), renameFolder(id, name),
    deleteFolder(id), createTag(name) and deleteTag(tag). */
export function NotesNav({ notes, orphans, library, filter, onFilter, actions }) {
  const { folders, tags } = library;
  const { view, tag } = filter;
  const counts = React.useMemo(() => countNotes(notes, view, orphans), [notes, view, orphans]);
  const [open, setOpen] = React.useState(false); // only matters where the disclosure is shown
  const [menu, setMenu] = React.useState(null); // { at, folder } or { at, tag }
  const [task, setTask] = React.useState(null); // { type: "create" | "rename" | "delete", folder?, tag? }
  const [find, setFind] = React.useState("");
  const closeMenu = React.useCallback(() => setMenu(null), []);
  const endTask = () => setTask(null);

  const show = (next) => { onFilter(next); setOpen(false); };
  const count = (v) => counts.views.get(v) || 0;

  const wanted = cleanTagName(find);
  const existing = findTag(tags, find);
  const shown = wanted ? tags.filter((t) => nameKey(t).includes(nameKey(wanted))) : tags;
  const createTag = () => { actions.createTag(wanted); setFind(""); };
  const pickTag = (t) => show({ view, tag: t === tag ? null : t });

  const viewName = view === "all" ? "All Notes" : view === "favorites" ? "Favorites" : view === "orphans" ? "Orphan Notes" : view === "trash" ? "Trash" : view === "unfiled" ? "Unfiled"
    : folders.find((f) => f.id === view)?.name;

  return (
    <nav className="pkt-notes-nav" aria-label="Folders and tags">
      <button type="button" className="pkt-notes-nav__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="folder" size={14} />
        <span className="pkt-notes-nav__name">{viewName}{tag ? " · #" + tag : ""}</span>
        <Icon name="chevron-down" size={14} style={{ transform: open ? "rotate(180deg)" : undefined }} />
      </button>
      <div className={"pkt-notes-nav__body" + (open ? "" : " pkt-notes-nav__body--closed")}>
        <NavItem icon="notebook-text" name="All Notes" count={count("all")} on={view === "all"} onClick={() => show({ view: "all", tag: null })} />
        <NavItem icon="star" name="Favorites" count={count("favorites")} on={view === "favorites"} onClick={() => show({ view: "favorites", tag: null })} />
        <NavItem icon="unlink" name="Orphan Notes" count={count("orphans")} on={view === "orphans"} onClick={() => show({ view: "orphans", tag: null })} />
        <NavItem icon="trash-2" name="Trash" count={count("trash")} on={view === "trash"} onClick={() => show({ view: "trash", tag: null })} />

        <div className="pkt-notes-nav__head">
          Folders
          <IconButton icon="folder-plus" label="New folder" size="sm" onClick={() => setTask({ type: "create" })} />
        </div>
        {task?.type === "create" ? <FolderNameField folders={folders} onSave={actions.createFolder} onDone={endTask} /> : null}
        {folders.length ? (
          <NavItem icon="inbox" name="Unfiled" count={count("unfiled")} on={view === "unfiled"} onClick={() => show({ view: "unfiled", tag: null })} />
        ) : task ? null : <div className="pkt-notes-nav__note">No folders yet.</div>}
        {folders.map((f) => {
          if (task?.folder === f && task.type === "rename") {
            return <FolderNameField key={f.id} folders={folders} folder={f} onSave={(name) => actions.renameFolder(f.id, name)} onDone={endTask} />;
          }
          return (
            <React.Fragment key={f.id}>
              <NavItem icon="folder" name={f.name} count={count(f.id)} on={view === f.id}
                onClick={() => show({ view: f.id, tag: null })} onMenu={(at) => setMenu({ at, folder: f })} />
              {task?.folder === f ? (
                <Confirm title={`Delete “${f.name}”?`} onCancel={endTask}
                  text={count(f.id) ? `Its ${plural(count(f.id))} will be kept and moved to Unfiled.` : "This folder is empty."}
                  onConfirm={() => { actions.deleteFolder(f.id); endTask(); }} />
              ) : null}
            </React.Fragment>
          );
        })}

        <div className="pkt-notes-nav__head">Tags</div>
        <form className="pkt-notes-nav__form" onSubmit={(e) => {
          e.preventDefault();
          if (existing) { onFilter({ view, tag: existing }); setFind(""); }
          else if (wanted) createTag();
        }}>
          <Input aria-label="Find or create a tag" placeholder="Find or create…" maxLength={NAME_MAX * 2} autoComplete="off" spellCheck={false}
            value={find} onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || !find) return;
              e.stopPropagation();
              if (!e.nativeEvent.isComposing) setFind("");
            }} />
        </form>
        {shown.map((t) => (
          <React.Fragment key={t}>
            <NavItem icon="tag" name={t} count={counts.tags.get(t) || 0} on={t === tag}
              onClick={() => pickTag(t)} onMenu={(at) => setMenu({ at, tag: t })} />
            {task?.tag === t ? (
              <Confirm title={`Delete the tag “${t}”?`} text="It will be removed from every note, including those in the Trash. The notes are kept." onCancel={endTask}
                onConfirm={() => { actions.deleteTag(t); endTask(); }} />
            ) : null}
          </React.Fragment>
        ))}
        {wanted && !existing ? (
          <Button variant="ghost" size="sm" icon="plus" onClick={createTag} style={{ maxWidth: "100%" }}>
            <span className="pkt-notes-nav__name">Create “{wanted}”</span>
          </Button>
        ) : null}
      </div>
      {menu ? (
        <NotesMenu at={menu.at} label={menu.folder ? "Folder actions" : "Tag actions"} onClose={closeMenu} items={menu.folder ? [
          { icon: "pencil", label: "Rename", run: () => setTask({ type: "rename", folder: menu.folder }) },
          { icon: "trash-2", label: "Delete folder", danger: true, run: () => setTask({ type: "delete", folder: menu.folder }) },
        ] : [
          { icon: "trash-2", label: "Delete tag", danger: true, run: () => setTask({ type: "delete", tag: menu.tag }) },
        ]} />
      ) : null}
    </nav>
  );
}

/** The folder and tags of the open note. `onAddTags(names)` creates the ones that don't exist. */
export function NoteOrganizer({ note, library, onMove, onAddTags, onRemoveTag }) {
  const [text, setText] = React.useState("");
  const [status, setStatus] = React.useState("");
  const listId = React.useId();
  const tags = note.tags || [];

  const submit = () => {
    const names = text.split(",").map(cleanTagName).filter(Boolean);
    const fresh = names.filter((n) => !findTag(tags, n));
    if (fresh.length) onAddTags(fresh);
    setStatus(names.length && !fresh.length ? "Already added" : "");
    setText("");
  };

  return (
    <div className="pkt-notes-org">
      {library.folders.length ? (
        <Select aria-label="Folder" title="Folder" value={note.folderId || ""} onChange={(e) => onMove(e.target.value || null)}
          options={[{ value: "", label: "Unfiled" }, ...library.folders.map((f) => ({ value: f.id, label: f.name }))]} />
      ) : null}
      {tags.map((t) => (
        <Badge key={t}>
          <span className="pkt-notes-tag">
            #{t}
            <button type="button" aria-label={`Remove tag ${t}`} title="Remove tag" onClick={() => onRemoveTag(t)}><Icon name="x" size={12} /></button>
          </span>
        </Badge>
      ))}
      <Input aria-label="Add a tag" placeholder="Add tag…" list={listId} maxLength={200} autoComplete="off" spellCheck={false}
        value={text} style={{ width: 130 }}
        onChange={(e) => { setText(e.target.value); setStatus(""); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === ",") { e.preventDefault(); submit(); }
          // Escape leaves the field (and closes its suggestions) before it closes the window.
          if (e.key === "Escape") { e.stopPropagation(); setText(""); e.currentTarget.blur(); }
        }} />
      <datalist id={listId}>
        {library.tags.filter((t) => !tags.includes(t)).map((t) => <option key={t} value={t} />)}
      </datalist>
      <span className="pkt-notes-org__status" role="status">{status}</span>
    </div>
  );
}
