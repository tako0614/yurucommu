// Mirror detectLanguage in src/i18n/state.ts before the app bundle runs.
(() => {
  try {
    let language = localStorage.getItem("language");
    if (language !== "ja" && language !== "en") {
      language =
        (navigator.language || "").split("-")[0] === "ja" ? "ja" : "en";
    }
    document.documentElement.lang = language;
  } catch {
    // Keep the document default if storage is unavailable.
  }
})();
