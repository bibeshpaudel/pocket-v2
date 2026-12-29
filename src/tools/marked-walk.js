// Pocket — a linear-time stand-in for Marked's `walkTokens`. The library's own collects every
// callback's result with `values = values.concat(…)`, which is quadratic: over a second on a
// 200k-character document. A synchronous parse throws those results away, so this visits the
// same tokens in the same order and keeps nothing. Only valid for `async: false`.

export function walkTokens(tokens, callback) {
  // for…of on purpose: the footnote extension appends to this array while it is being walked.
  for (const token of tokens) {
    callback.call(this, token);
    if (token.type === "table") {
      for (const cell of token.header) this.walkTokens(cell.tokens, callback);
      for (const row of token.rows) for (const cell of row) this.walkTokens(cell.tokens, callback);
    } else if (token.type === "list") {
      this.walkTokens(token.items, callback);
    } else {
      const childTokens = this.defaults.extensions?.childTokens?.[token.type];
      if (childTokens) childTokens.forEach((key) => this.walkTokens(token[key].flat(Infinity), callback));
      else if (token.tokens) this.walkTokens(token.tokens, callback);
    }
  }
}
