import { createSignal, onMount } from "solid-js";
import { useAtomValue } from "solid-jotai";
import { actorAtom } from "../../atoms/auth.ts";
import { fetchAlsoKnownAs, setAlsoKnownAs } from "../../lib/api.ts";

interface AccountAliasEditorOptions {
  setError: (message: string | null) => void;
  fallbackError: () => string;
}

export function createAccountAliasEditor({
  setError,
  fallbackError,
}: AccountAliasEditorOptions) {
  const [aliases, setAliases] = createSignal<string[]>([""]);
  const [savingAliases, setSavingAliases] = createSignal(false);
  const [aliasesSaved, setAliasesSaved] = createSignal(false);
  const actor = useAtomValue(actorAtom);

  // The server replaces the complete list, so load existing entries when the
  // editor opens.
  onMount(async () => {
    const me = actor();
    if (!me) return;
    try {
      const existing = await fetchAlsoKnownAs(me.ap_id);
      if (existing.length > 0) setAliases(existing);
    } catch (e) {
      console.error("Failed to load existing aliases:", e);
    }
  });

  const editAliases = (edit: (previous: string[]) => string[]) => {
    setAliasesSaved(false);
    setAliases(edit);
  };

  const updateAlias = (index: number, value: string) => {
    editAliases((previous) =>
      previous.map((entry, row) => (row === index ? value : entry)),
    );
  };
  const addAlias = () => {
    editAliases((previous) => [...previous, ""]);
  };
  const removeAlias = (index: number) => {
    editAliases((previous) =>
      previous.length === 1 ? [""] : previous.filter((_, row) => row !== index),
    );
  };

  const saveAliases = async () => {
    if (savingAliases()) return;
    setSavingAliases(true);
    setError(null);
    setAliasesSaved(false);
    try {
      const cleaned = aliases()
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      await setAlsoKnownAs(cleaned);
      setAliases(cleaned.length > 0 ? cleaned : [""]);
      setAliasesSaved(true);
    } catch (e) {
      console.error("Failed to save aliases:", e);
      setError(e instanceof Error ? e.message : fallbackError());
    } finally {
      setSavingAliases(false);
    }
  };

  return {
    aliases,
    savingAliases,
    aliasesSaved,
    updateAlias,
    addAlias,
    removeAlias,
    saveAliases,
  };
}
