// Pocket — built-in Markdown templates. The bodies are plain files in ./markdown-templates/.
// To add one: drop a .md file there, import it, and add an entry to TEMPLATES.
import readme from "./markdown-templates/readme.md?raw";
import projectDocs from "./markdown-templates/project-documentation.md?raw";
import technicalDocs from "./markdown-templates/technical-documentation.md?raw";
import changelog from "./markdown-templates/changelog.md?raw";
import meetingNotes from "./markdown-templates/meeting-notes.md?raw";
import taskList from "./markdown-templates/task-list.md?raw";
import bugReport from "./markdown-templates/bug-report.md?raw";
import proposal from "./markdown-templates/project-proposal.md?raw";
import blogPost from "./markdown-templates/blog-post.md?raw";
import personalNotes from "./markdown-templates/personal-notes.md?raw";

// Display order of the groups in the picker.
export const TEMPLATE_CATEGORIES = ["Documentation", "Planning & work", "Writing"];

const template = (entry, body) => ({ ...entry, content: body.replace(/\r\n?/g, "\n") });

export const TEMPLATES = [
  template({ id: "readme", category: "Documentation", name: "README.md", icon: "book-open",
    description: "Introduce a project: features, setup, usage and license." }, readme),
  template({ id: "project-docs", category: "Documentation", name: "Project Documentation", icon: "folder-kanban",
    description: "Goals, scope, team, timeline and risks." }, projectDocs),
  template({ id: "technical-docs", category: "Documentation", name: "Technical Documentation", icon: "file-code",
    description: "Architecture, configuration, API reference and troubleshooting." }, technicalDocs),
  template({ id: "changelog", category: "Documentation", name: "Changelog", icon: "history",
    description: "Versioned release notes in Keep a Changelog style." }, changelog),
  template({ id: "meeting-notes", category: "Planning & work", name: "Meeting Notes", icon: "users",
    description: "Attendees, agenda, decisions and action items." }, meetingNotes),
  template({ id: "task-list", category: "Planning & work", name: "Task List / Checklist", icon: "list-checks",
    description: "Today, this week, waiting on and done." }, taskList),
  template({ id: "bug-report", category: "Planning & work", name: "Bug Report", icon: "bug",
    description: "Reproduction steps, expected and actual behaviour." }, bugReport),
  template({ id: "proposal", category: "Planning & work", name: "Project Proposal", icon: "lightbulb",
    description: "Problem, solution, timeline, budget and decision." }, proposal),
  template({ id: "blog-post", category: "Writing", name: "Blog Post", icon: "pen-line",
    description: "Title, summary, sections and a conclusion." }, blogPost),
  template({ id: "personal-notes", category: "Writing", name: "Personal Notes", icon: "sticky-note",
    description: "Key points, quotes, ideas and next steps." }, personalNotes),
];

/** Templates whose name, description or category contain every word of the query. */
export function searchTemplates(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return TEMPLATES.filter((t) => {
    const text = (t.name + " " + t.description + " " + t.category).toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
