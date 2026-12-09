import { describe, expect, it } from "vitest";
import { createDefaultColumns } from "../src/server/seedDefaults.js";
import { formatCardId, renderActionTemplate } from "../src/shared/template.js";

describe("renderActionTemplate", () => {
  it("replaces card, column, and board placeholders", () => {
    const rendered = renderActionTemplate(
      "Work on {{card.id}} ({{card.priority}}) in {{column.title}}: {{card.title}}\nTags: {{card.tags}}\nWorkspace: {{board.workspacePath}}\nChecklist:\n{{card.checklist}}\nKeep {{unknown.key}}",
      {
        board: {
          id: "b1",
          name: "Kanban Gravity",
          description: "Plugin board",
          workspacePath: "/tmp/demo",
        },
        column: {
          id: "plan",
          title: "Plan",
        },
        card: {
          id: "KBG-04",
          title: "Wire MCP App UI",
          description: "Connect React hooks",
          priority: "high",
          tags: ["ui", "mcp"],
          notes: "Follow CSP rules",
          linkedFiles: ["src/ui/App.tsx"],
          checklist: [
            { id: "1", text: "Bundle single-file", done: true },
            { id: "2", text: "Test theme sync", done: false },
          ],
        },
      },
    );

    expect(rendered).toContain(
      "Work on KBG-04 (high) in Plan: Wire MCP App UI",
    );
    expect(rendered).toContain("Tags: ui, mcp");
    expect(rendered).toContain("Workspace: /tmp/demo");
    expect(rendered).toContain("- [x] Bundle single-file");
    expect(rendered).toContain("- [ ] Test theme sync");
    expect(rendered).toContain("Keep {{unknown.key}}");
  });

  it("formats sequential card IDs cleanly", () => {
    expect(formatCardId("kbg", 1)).toBe("KBG-01");
    expect(formatCardId("mob", 14)).toBe("MOB-14");
  });

  it("includes plan persistence and checklist preservation in default Draft Plan template", () => {
    const planColumn = createDefaultColumns().find((col) => col.id === "plan");
    expect(planColumn?.action?.label).toBe("Draft Plan");
    const template = planColumn?.action?.promptTemplate ?? "";
    expect(template).toContain("docs/plans/");
    expect(template).toContain("linkedFiles");
    expect(template).toContain("omit `checklist`");
  });
});
