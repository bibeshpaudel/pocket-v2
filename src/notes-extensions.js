// Pocket Notes — what a rich note can contain (the editor schema). No React, so the
// tests can build the same schema in node.
import StarterKit from "@tiptap/starter-kit";
import { TaskList, TaskItem } from "@tiptap/extension-list";

export const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false, // a click places the cursor; Ctrl/⌘+click opens (NotesEditor)
      autolink: true,
      defaultProtocol: "https",
      HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow" },
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
];

// Markdown-style typing shortcuts ("# ", "- ", "[ ] ", "`code`"…). Bold, italic and strike
// are left out so that __init__ or a*b*c is never silently rewritten in a developer's note.
export const inputRules = [
  "heading", "bulletList", "orderedList", "taskItem", "blockquote", "codeBlock", "horizontalRule", "code",
];
// Pasted text stays as it was; only URLs become links.
export const pasteRules = ["link"];
