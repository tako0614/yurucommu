import { expect, mock, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { CommunityDetail, CommunitySettings } from "../../lib/api.ts";
import type { Toast } from "../../atoms/toast.ts";

const updateCommunitySettings = mock(
  async (_name: string, _settings: CommunitySettings): Promise<void> => {},
);
const uploadProductMedia = mock(async (_file: File) => ({
  url: "https://example.test/media/new-icon.png",
}));
mock.module("../../lib/api.ts", () => ({ updateCommunitySettings }));
mock.module("../../lib/media-upload.ts", () => ({ uploadProductMedia }));

const { useCommunitySettingsEditor } =
  await import("./useCommunitySettingsEditor.ts");

const baseCommunity: CommunityDetail = {
  ap_id: "https://example.test/ap/groups/kissa",
  name: "kissa",
  display_name: "Kissa Builders",
  summary: "Coffee & build notes",
  icon_url: "https://example.test/media/icon.png",
  visibility: "public",
  join_policy: "open",
  post_policy: "members",
  member_count: 10,
  post_count: 5,
  created_by: "https://example.test/ap/users/you",
  created_at: "2026-07-01T10:00:00.000Z",
  is_member: true,
  member_role: "owner",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness() {
  return createRoot((dispose) => {
    const [community, setCommunity] = createSignal<CommunityDetail | null>(
      baseCommunity,
    );
    const [toasts, setToasts] = createSignal<Toast[]>([]);
    const events: string[] = [];
    const editor = useCommunitySettingsEditor({
      community,
      onAcknowledged: (updated) => {
        events.push(
          `ack:${editor.settingsForm().display_name}:${editor.savingSettings()}:${toasts().length}`,
        );
        setCommunity((prev) =>
          prev
            ? {
                ...prev,
                display_name: updated.display_name,
                summary: updated.summary,
                icon_url: updated.icon_url,
                visibility: updated.visibility,
                join_policy: updated.join_policy,
                post_policy: updated.post_policy,
              }
            : null,
        );
      },
      t: (key) => key,
      writeToast: setToasts,
    });
    return { dispose, community, setCommunity, toasts, events, editor };
  });
}

test("the original AP ID source reseeds on same-ID object replacement", async () => {
  const h = harness();
  await Promise.resolve();
  expect(h.editor.settingsForm().display_name).toBe("Kissa Builders");
  h.editor.setSettingsForm((prev) => ({ ...prev, summary: "Draft" }));
  expect(h.editor.settingsForm().summary).toBe("Draft");
  h.setCommunity((prev) => ({ ...prev!, member_count: 11 }));
  await Promise.resolve();
  expect(h.editor.settingsForm().summary).toBe("Coffee & build notes");
  expect(h.editor.isSettingsDirty()).toBe(false);
  h.setCommunity({
    ...baseCommunity,
    ap_id: "https://example.test/ap/groups/other",
    name: "other",
    summary: "Other saved summary",
  });
  await Promise.resolve();
  expect(h.editor.settingsForm().summary).toBe("Other saved summary");
  expect(h.editor.isSettingsDirty()).toBe(false);
  h.dispose();
});

test("save keeps the name transport, duplicate gate, ACK ordering and retry", async () => {
  const h = harness();
  await Promise.resolve();
  h.editor.setSettingsForm((prev) => ({
    ...prev,
    display_name: "  Kissa Club  ",
    summary: "  Updated  ",
  }));
  const pending = deferred<void>();
  updateCommunitySettings.mockImplementationOnce(async () => pending.promise);
  const first = h.editor.handleSaveSettings();
  const duplicate = h.editor.handleSaveSettings();
  expect(updateCommunitySettings).toHaveBeenCalledTimes(1);
  expect(updateCommunitySettings).toHaveBeenCalledWith(
    "kissa",
    expect.objectContaining({
      display_name: "Kissa Club",
      summary: "Updated",
    }),
  );
  expect(h.editor.savingSettings()).toBe(true);
  pending.resolve();
  await Promise.all([first, duplicate]);
  expect(h.events).toEqual(["ack:  Kissa Club  :true:0"]);
  expect(h.community()?.display_name).toBe("Kissa Club");
  expect(h.editor.settingsForm().display_name).toBe("Kissa Club");
  expect(h.editor.isSettingsDirty()).toBe(false);
  expect(h.toasts().at(-1)).toMatchObject({
    message: "feedback.settingsSaved",
    kind: "success",
  });

  updateCommunitySettings.mockImplementationOnce(async () => {
    throw new Error("failed");
  });
  h.editor.setSettingsForm((prev) => ({ ...prev, summary: "Retry draft" }));
  await h.editor.handleSaveSettings();
  expect(h.editor.settingsForm().summary).toBe("Retry draft");
  expect(h.editor.settingsError()).toBe("feedback.settingsFailed");
  expect(h.editor.savingSettings()).toBe(false);
  expect(h.toasts().at(-1)).toMatchObject({
    message: "feedback.settingsFailed",
    kind: "error",
  });
  h.dispose();
});

test("icon preview revokes on replace, route clear, save and owner cleanup", async () => {
  const created: string[] = [];
  const revoked: string[] = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const url = `blob:test-${created.length + 1}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => revoked.push(url);
  try {
    const h = harness();
    await Promise.resolve();
    const input = (file: File) => ({ files: [file], value: "file" });
    const first = input(new File(["one"], "one.png", { type: "image/png" }));
    await h.editor.handleIconUpload({
      currentTarget: first as unknown as HTMLInputElement,
    } as Event & { currentTarget: HTMLInputElement });
    expect(first.value).toBe("");
    expect(h.editor.iconPreview()).toBe("blob:test-1");
    expect(h.editor.settingsForm().icon_url).toBe(
      "https://example.test/media/new-icon.png",
    );
    const second = input(new File(["two"], "two.png", { type: "image/png" }));
    await h.editor.handleIconUpload({
      currentTarget: second as unknown as HTMLInputElement,
    } as Event & { currentTarget: HTMLInputElement });
    expect(revoked).toEqual(["blob:test-1"]);
    h.editor.clearForRouteChange();
    expect(revoked).toEqual(["blob:test-1", "blob:test-2"]);
    expect(h.editor.iconPreview()).toBeNull();
    const third = input(
      new File(["three"], "three.png", { type: "image/png" }),
    );
    await h.editor.handleIconUpload({
      currentTarget: third as unknown as HTMLInputElement,
    } as Event & { currentTarget: HTMLInputElement });
    await h.editor.handleSaveSettings();
    expect(revoked).toEqual(["blob:test-1", "blob:test-2", "blob:test-3"]);
    const fourth = input(new File(["four"], "four.png", { type: "image/png" }));
    await h.editor.handleIconUpload({
      currentTarget: fourth as unknown as HTMLInputElement,
    } as Event & { currentTarget: HTMLInputElement });
    h.dispose();
    expect(revoked).toEqual([
      "blob:test-1",
      "blob:test-2",
      "blob:test-3",
      "blob:test-4",
    ]);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test("pending icon upload retains the original late-result behavior", async () => {
  const pending = deferred<{ url: string }>();
  uploadProductMedia.mockClear();
  uploadProductMedia.mockImplementationOnce(async () => pending.promise);
  const h = harness();
  await Promise.resolve();
  const firstInput = {
    files: [new File(["one"], "one.png", { type: "image/png" })],
    value: "file",
  } as unknown as HTMLInputElement;
  const request = h.editor.handleIconUpload({
    currentTarget: firstInput,
  } as Event & { currentTarget: HTMLInputElement });
  expect(h.editor.uploadingIcon()).toBe(true);
  const secondInput = {
    files: [new File(["two"], "two.png", { type: "image/png" })],
    value: "file",
  } as unknown as HTMLInputElement;
  await h.editor.handleIconUpload({
    currentTarget: secondInput,
  } as Event & { currentTarget: HTMLInputElement });
  expect(uploadProductMedia).toHaveBeenCalledTimes(1);
  expect(secondInput.value).toBe("");

  h.editor.clearForRouteChange();
  h.setCommunity({
    ...baseCommunity,
    ap_id: "https://example.test/ap/groups/other",
    name: "other",
  });
  await Promise.resolve();
  pending.resolve({ url: "https://example.test/media/late.png" });
  await request;
  expect(h.editor.settingsForm().icon_url).toBe(
    "https://example.test/media/late.png",
  );
  expect(h.editor.iconPreview()).toStartWith("blob:");
  expect(firstInput.value).toBe("");
  expect(h.editor.uploadingIcon()).toBe(false);
  h.dispose();
});
