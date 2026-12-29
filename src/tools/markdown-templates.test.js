import { describe, it, expect } from "vitest";
import { TEMPLATES, TEMPLATE_CATEGORIES, searchTemplates } from "./markdown-templates.js";

describe("markdown templates", () => {
  it("offers the built-in set, each complete and uniquely identified", () => {
    expect(TEMPLATES).toHaveLength(10);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) {
      expect(TEMPLATE_CATEGORIES).toContain(t.category);
      expect(t.name && t.icon && t.description).toBeTruthy();
      expect(t.content).toMatch(/^# /);
      expect(t.content).not.toContain("\r");
    }
  });

  it("has no unclosed code fences and no `$`, which the renderer would read as math", () => {
    for (const t of TEMPLATES) {
      expect((t.content.match(/^```/gm) || []).length % 2, t.id).toBe(0);
      expect(t.content, t.id).not.toContain("$");
    }
  });

  it("searches name, description and category", () => {
    expect(searchTemplates("")).toHaveLength(TEMPLATES.length);
    expect(searchTemplates("  BUG ").map((t) => t.id)).toEqual(["bug-report"]);
    expect(searchTemplates("writing").map((t) => t.id)).toEqual(["blog-post", "personal-notes"]);
    expect(searchTemplates("decisions meeting").map((t) => t.id)).toEqual(["meeting-notes"]);
    expect(searchTemplates("zzz")).toEqual([]);
  });
});
