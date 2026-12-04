import { Show } from "solid-js";
import { Portal } from "solid-js/web";
import { useI18n } from "../../lib/i18n.tsx";
import { useDialog } from "../../lib/useDialog.ts";
import { createCommunityForm } from "./createCommunityForm.ts";

interface CreateScopeModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreateScopeModal(props: CreateScopeModalProps) {
  const { t } = useI18n();
  const {
    name,
    setName,
    displayName,
    setDisplayName,
    summary,
    setSummary,
    submitting,
    nameInvalid,
    isReserved,
    canSubmit,
    close,
    handleSubmit,
  } = createCommunityForm({ t, onClose: () => props.onClose() });
  let dialogRef: HTMLFormElement | undefined;

  useDialog({
    isOpen: () => props.open,
    onClose: close,
    container: () => dialogRef,
  });

  return (
    <Show when={props.open}>
      <Portal>
        <div
          class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <form
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("scope.createTitle")}
            onSubmit={handleSubmit}
            class="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-neutral-800 bg-neutral-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:pb-5"
          >
            <h2 class="text-base font-bold text-white">
              {t("scope.createTitle")}
            </h2>
            <p class="mt-1 text-sm text-neutral-400">{t("scope.createDesc")}</p>

            <div class="mt-4 space-y-4">
              {/* The display name comes first: it is where the community's own
                  name, in any script, goes. */}
              <div>
                <label
                  for="create-scope-display-name"
                  class="mb-1 block text-sm font-medium text-neutral-300"
                >
                  {t("scope.createDisplayName")}
                </label>
                <input
                  id="create-scope-display-name"
                  type="text"
                  value={displayName()}
                  onInput={(e) => setDisplayName(e.currentTarget.value)}
                  placeholder={t("scope.createDisplayNamePlaceholder")}
                  maxlength={64}
                  disabled={submitting()}
                  class="w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white outline-none placeholder-neutral-500 focus:border-[var(--accent)] disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  for="create-scope-name"
                  class="mb-1 block text-sm font-medium text-neutral-300"
                >
                  {t("scope.createName")}
                </label>
                {/* The name becomes the community's @handle, so the field reads
                    as one: a Japanese name typed here only turned the hint
                    amber and left 作成する disabled. The @ sits over the
                    input, so the whole box still takes a tap and keeps the
                    sibling fields' focus state. */}
                <div class="relative">
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-neutral-500 select-none"
                  >
                    @
                  </span>
                  <input
                    id="create-scope-name"
                    type="text"
                    value={name()}
                    onInput={(e) => setName(e.currentTarget.value)}
                    placeholder={t("scope.createNamePlaceholder")}
                    maxlength={32}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    disabled={submitting()}
                    aria-describedby="create-scope-name-hint"
                    aria-invalid={nameInvalid()}
                    class="w-full rounded-lg border border-neutral-800 bg-neutral-950 py-2 pr-3 pl-7 text-sm text-white outline-none placeholder-neutral-500 focus:border-[var(--accent)] disabled:opacity-50"
                  />
                </div>
                <Show
                  when={isReserved()}
                  fallback={
                    <p
                      id="create-scope-name-hint"
                      class={`mt-1 text-xs ${
                        nameInvalid() ? "text-amber-400" : "text-neutral-500"
                      }`}
                    >
                      {t("scope.createNameHint")}
                    </p>
                  }
                >
                  <p
                    id="create-scope-name-hint"
                    class="mt-1 text-xs text-red-400"
                  >
                    {t("community.nameReserved")}
                  </p>
                </Show>
              </div>

              <div>
                <label
                  for="create-scope-summary"
                  class="mb-1 block text-sm font-medium text-neutral-300"
                >
                  {t("scope.createSummary")}
                </label>
                <textarea
                  id="create-scope-summary"
                  value={summary()}
                  onInput={(e) => setSummary(e.currentTarget.value)}
                  placeholder={t("scope.createSummaryPlaceholder")}
                  rows={3}
                  maxlength={500}
                  disabled={submitting()}
                  class="w-full resize-none rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white outline-none placeholder-neutral-500 focus:border-[var(--accent)] disabled:opacity-50"
                />
              </div>
            </div>

            <div class="mt-5 flex gap-2">
              <button
                type="button"
                onClick={close}
                disabled={submitting()}
                class="flex-1 min-h-11 md:min-h-0 rounded-full bg-neutral-800 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-neutral-700 disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={!canSubmit()}
                class="flex-1 min-h-11 md:min-h-0 rounded-full bg-accent px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50"
              >
                {submitting() ? t("scope.creating") : t("scope.createSubmit")}
              </button>
            </div>
          </form>
        </div>
      </Portal>
    </Show>
  );
}
