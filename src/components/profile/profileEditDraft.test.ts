import { expect, test } from "bun:test";
import type { Actor } from "../../types/index.ts";
import { createProfileEditDraft } from "./profileEditDraft.ts";

function profile(name: string): Actor {
  return {
    ap_id: `https://example.test/ap/users/${name}`,
    name,
    summary: "Original bio",
    is_private: true,
    icon_url: "https://example.test/icon.png",
    header_url: "https://example.test/header.png",
    fields: [{ name: "Site", value: "old" }],
  } as Actor;
}

test("a new editor snapshots the current profile and owns an independent draft", () => {
  const actor = profile("Alice");
  const draft = createProfileEditDraft(actor);
  expect(draft.editName()).toBe("Alice");
  expect(draft.editSummary()).toBe("Original bio");
  expect(draft.editIsPrivate()).toBe(true);
  expect(draft.editIconUrl()).toBe("https://example.test/icon.png");
  expect(draft.editHeaderUrl()).toBe("https://example.test/header.png");
  draft.setEditFields([{ name: "Site", value: "new" }]);
  expect(actor.fields?.[0].value).toBe("old");

  const sameActorReopened = createProfileEditDraft(actor);
  expect(sameActorReopened.editFields()[0].value).toBe("old");
  const reopened = createProfileEditDraft(profile("Bob"));
  expect(reopened.editName()).toBe("Bob");
  expect(reopened.editFields()[0].value).toBe("old");
});

test("Save returns the same trimmed replacement payload used by the route", () => {
  const draft = createProfileEditDraft(profile("Alice"));
  draft.setEditName("  New name  ");
  draft.setEditSummary("  New bio  ");
  draft.setEditIsPrivate(false);
  draft.setEditIconUrl("");
  draft.setEditHeaderUrl("https://example.test/new-header.png");
  draft.setEditFields([
    { name: " A ", value: " 1 " },
    { name: "", value: "drop" },
    { name: " B ", value: " 2 " },
    { name: " C ", value: " 3 " },
    { name: " D ", value: " 4 " },
    { name: " E ", value: " 5 " },
  ]);
  const submitted = draft.submitted();
  expect(submitted).toEqual({
    name: "New name",
    summary: "New bio",
    icon_url: undefined,
    header_url: "https://example.test/new-header.png",
    is_private: false,
    fields: [
      { name: "A", value: "1" },
      { name: "B", value: "2" },
      { name: "C", value: "3" },
      { name: "D", value: "4" },
    ],
  });
  draft.setEditName("later");
  draft.setEditFields([{ name: "later", value: "later" }]);
  expect(submitted.name).toBe("New name");
  expect(submitted.fields[0]).toEqual({ name: "A", value: "1" });
});

test("empty name and bio remain deliberate clears in the submitted snapshot", () => {
  const draft = createProfileEditDraft(profile("Alice"));
  draft.setEditName("   ");
  draft.setEditSummary("  ");
  const submitted = draft.submitted();
  expect(submitted.name).toBe("");
  expect(submitted.summary).toBe("");
});
