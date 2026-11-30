import assert from "node:assert/strict";
import { createEffect, createRoot } from "solid-js";

const values = new Map([["language", '"ja"']]);
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
};
Object.defineProperties(globalThis, {
  localStorage: { value: storage },
  window: { value: { localStorage: storage } },
  navigator: { value: { language: "en-US" } },
});

const { useI18n } = await import("../lib/i18n.tsx");
const labels: string[][] = [];
const mounted = createRoot((dispose) => {
  const { language, setLanguage, t } = useI18n();
  createEffect(() => {
    labels.push([t("settings.title"), t("settings.language")]);
  });
  return {
    toggle: () => setLanguage(language() === "ja" ? "en" : "ja"),
    dispose,
  };
});

try {
  assert.deepEqual(labels, [["設定", "言語"]]);
  mounted.toggle();
  assert.equal(values.get("language"), '"en"');
  assert.deepEqual(labels, [
    ["設定", "言語"],
    ["Settings", "Language"],
  ]);
  mounted.toggle();
  assert.deepEqual([...values], [["language", '"ja"']]);
  assert.deepEqual(labels, [
    ["設定", "言語"],
    ["Settings", "Language"],
    ["設定", "言語"],
  ]);
} finally {
  mounted.dispose();
}
