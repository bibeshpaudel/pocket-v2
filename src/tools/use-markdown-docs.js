// Pocket — React binding for the Markdown document store: wires one editing session to the
// browser's storage, BroadcastChannel and page-lifecycle events.
import React from "react";
import { createDocSession } from "./markdown-docs.js";

// Merely touching window.localStorage throws when site data is blocked. The store treats a
// throwing storage as "save failed", so hand it one instead of crashing.
function storageOf(name) {
  try { if (window[name]) return window[name]; } catch (e) { /* blocked */ }
  const fail = () => { throw new Error(name + " unavailable"); };
  return { length: 0, key: () => null, getItem: fail, setItem: fail, removeItem: fail };
}

// The channel outlives the session so StrictMode's mount/unmount/mount can reuse it.
let channel;
function getChannel() {
  if (channel === undefined) {
    try { channel = new BroadcastChannel("pocket-md"); } catch (e) { channel = null; }
  }
  return channel;
}

export function useMarkdownDocs(sample) {
  const [docs] = React.useState(() => createDocSession({
    local: storageOf("localStorage"),
    session: storageOf("sessionStorage"),
    channel: getChannel(),
    sample,
  }));
  const state = React.useSyncExternalStore(docs.subscribe, docs.getState);

  React.useEffect(() => {
    docs.start();
    const onHidden = () => { if (document.visibilityState === "hidden") docs.flush(); };
    const onShow = (e) => { if (e.persisted) docs.start(); }; // back/forward cache: events were missed
    const onFocus = () => { docs.check(); docs.refreshDocs(); };
    // Only prompts when edits genuinely can't be stored.
    const onBeforeUnload = (e) => { if (!docs.flush()) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("storage", docs.onStorage);
    window.addEventListener("pagehide", docs.pause);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onFocus);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("storage", docs.onStorage);
      window.removeEventListener("pagehide", docs.pause);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onHidden);
      docs.stop();
    };
  }, [docs]);

  return [state, docs];
}
