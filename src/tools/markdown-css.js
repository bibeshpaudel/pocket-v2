// Pocket — styling for rendered Markdown. Shared by the live preview and by every export
// (markdown-export.js), so exported documents look like what is on screen.
export const MARKDOWN_CSS = `
.pkt-md { color: var(--text-primary); font-family: var(--font-sans); font-size: var(--text-base); line-height: 1.65; word-wrap: break-word; }
.pkt-md > :first-child { margin-top: 0; }
.pkt-md > :last-child { margin-bottom: 0; }
.pkt-md h1, .pkt-md h2, .pkt-md h3, .pkt-md h4, .pkt-md h5, .pkt-md h6 {
  font-weight: var(--weight-semibold); letter-spacing: var(--tracking-tight);
  line-height: 1.3; margin: 1.6em 0 0.6em; color: var(--text-primary);
}
.pkt-md h1 { font-size: var(--text-2xl); padding-bottom: 0.3em; border-bottom: 1px solid var(--border-default); }
.pkt-md h2 { font-size: var(--text-xl); padding-bottom: 0.3em; border-bottom: 1px solid var(--border-subtle); }
.pkt-md h3 { font-size: var(--text-lg); }
.pkt-md h4 { font-size: var(--text-md); }
.pkt-md h5, .pkt-md h6 { font-size: var(--text-base); color: var(--text-secondary); }
.pkt-md p { margin: 0.7em 0; }
.pkt-md a { color: var(--text-accent); text-decoration: none; }
.pkt-md a:hover { text-decoration: underline; }
.pkt-md ul, .pkt-md ol { margin: 0.7em 0; padding-left: 1.6em; }
.pkt-md li { margin: 0.25em 0; }
.pkt-md li::marker { color: var(--text-tertiary); }
.pkt-md ul.contains-task-list, .pkt-md .task-list-item { list-style: none; }
.pkt-md .task-list-item { margin-left: -1.4em; }
.pkt-md .task-list-item input { margin-right: 0.5em; accent-color: var(--accent); }
.pkt-md blockquote {
  margin: 0.9em 0; padding: 0.2em 0 0.2em 1em;
  border-left: 3px solid var(--border-strong); color: var(--text-secondary);
}
.pkt-md hr { border: none; border-top: 1px solid var(--border-default); margin: 1.6em 0; }
.pkt-md code {
  font-family: var(--font-mono); font-size: 0.88em;
  background: var(--surface-sunken); border: 1px solid var(--border-subtle);
  padding: 0.12em 0.36em; border-radius: var(--radius-sm);
}
.pkt-md pre {
  margin: 0.9em 0; padding: 14px 16px; overflow: auto;
  background: var(--code-bg); border-radius: var(--radius-md);
}
.pkt-md pre code { background: none; border: none; padding: 0; font-size: 13px; color: var(--code-fg); line-height: 1.6; }
.pkt-md table { border-collapse: collapse; margin: 0.9em 0; display: block; overflow-x: auto; }
.pkt-md th, .pkt-md td { border: 1px solid var(--border-default); padding: 6px 11px; }
.pkt-md th { background: var(--surface-sunken); font-weight: var(--weight-semibold); text-align: left; }
.pkt-md img { max-width: 100%; border-radius: var(--radius-md); }
.pkt-md kbd {
  font-family: var(--font-mono); font-size: 0.85em; padding: 0.15em 0.45em;
  background: var(--surface-sunken); border: 1px solid var(--border-default);
  border-bottom-width: 2px; border-radius: var(--radius-sm);
}
.pkt-md .footnotes { margin-top: 2em; padding-top: 1em; border-top: 1px solid var(--border-subtle); font-size: var(--text-sm); color: var(--text-secondary); }
.pkt-md .katex-display { overflow-x: auto; overflow-y: hidden; padding: 4px 0; }
/* highlight.js classes → brand syntax tokens (no external hljs theme) */
.pkt-md .hljs-keyword, .pkt-md .hljs-built_in, .pkt-md .hljs-type, .pkt-md .hljs-keyword { color: var(--syn-keyword); }
.pkt-md .hljs-string, .pkt-md .hljs-attr, .pkt-md .hljs-meta-string { color: var(--syn-string); }
.pkt-md .hljs-number, .pkt-md .hljs-literal { color: var(--syn-number); }
.pkt-md .hljs-comment, .pkt-md .hljs-quote { color: var(--syn-comment); font-style: italic; }
.pkt-md .hljs-title, .pkt-md .hljs-section, .pkt-md .hljs-name, .pkt-md .hljs-selector-id, .pkt-md .hljs-selector-class { color: var(--syn-key); }
.pkt-md .hljs-attribute, .pkt-md .hljs-variable, .pkt-md .hljs-template-variable { color: var(--syn-key); }
.pkt-md .hljs-tag, .pkt-md .hljs-punctuation { color: var(--syn-punct); }
.pkt-md .hljs-meta { color: var(--syn-comment); }
`;
