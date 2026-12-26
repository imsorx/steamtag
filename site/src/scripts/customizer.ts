import { buildBadgeQuery, defaultShowFields } from "../../../src/shared/options";
import { renderBadgeSvg } from "../../../src/shared/renderer";
import { SAMPLE_PROFILES } from "../../../src/shared/samples";
import type {
  BadgeBg,
  BadgeOptions,
  BadgeStyle,
  BadgeThemeName,
  ShowField,
} from "../../../src/shared/types";
import {
  activeShowCount,
  buildSnippets,
  type CustomizerSnippets,
  extractSvgDimensions,
  FIELD_SUPPORT,
  parseCustomAccent,
  svgToDataUri,
  toggleShowField,
} from "./customizer-helpers";

type SampleKey = keyof typeof SAMPLE_PROFILES;
type SnippetTabKey = keyof CustomizerSnippets;
type StatusTone = "idle" | "loading" | "success" | "error";

const DEFAULT_ORIGIN = "https://steamtag.sorx.space";

const TAB_LABELS: Record<SnippetTabKey, string> = {
  markdown: "Markdown",
  html: "HTML",
  curlSvg: "curl (SVG)",
  curlJson: "curl (JSON)",
  url: "Direct URL",
};

function resolveOrigin(): string {
  if (typeof window === "undefined") {
    return DEFAULT_ORIGIN;
  }
  const { protocol, origin } = window.location;
  if (protocol === "http:" || protocol === "https:") {
    return origin;
  }
  return DEFAULT_ORIGIN;
}

function errorMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return "Error (HTTP 400): Invalid username or SteamID64. Enter a 2-64 character vanity name or 17-digit SteamID64.";
    case 403:
      return "Error (HTTP 403): Access restricted for this profile. Try a public Steam account.";
    case 404:
      return "Error (HTTP 404): Steam profile not found. Check the vanity name or SteamID64 and try again.";
    case 502:
      return "Error (HTTP 502): Steam upstream returned an error. Wait a moment and try again.";
    default:
      return `Error (HTTP ${status}): Could not load live badge. Verify the username and try again.`;
  }
}

export function initBadgeCustomizer(): void {
  const root = document.getElementById("badge-customizer");
  if (!root) {
    return;
  }

  const usernameInput = document.getElementById("st-username") as HTMLInputElement | null;
  const bgRow = document.getElementById("st-bg-row");
  const labelRow = document.getElementById("st-label-row");
  const labelInput = document.getElementById("st-label") as HTMLInputElement | null;
  const accentInput = document.getElementById("st-accent") as HTMLInputElement | null;
  const accentErrorEl = document.getElementById("st-accent-error");
  const accentResetBtn = document.getElementById("st-accent-reset") as HTMLButtonElement | null;
  const showHintEl = document.getElementById("st-show-hint");
  const previewImg = document.getElementById("st-badge-preview") as HTMLImageElement | null;
  const loadLiveBtn = document.getElementById("st-load-live") as HTMLButtonElement | null;
  const resetSampleBtn = document.getElementById("st-reset-sample") as HTMLButtonElement | null;
  const liveStatusEl = document.getElementById("st-live-status");
  const previewMetaEl = document.getElementById("st-preview-meta");
  const snippetLabelEl = document.getElementById("st-snippet-label");
  const snippetCodeEl = document.getElementById("st-snippet-code");
  const snippetCopyBtn = document.getElementById("st-snippet-copy") as HTMLButtonElement | null;

  if (
    !usernameInput ||
    !labelInput ||
    !accentInput ||
    !previewImg ||
    !loadLiveBtn ||
    !resetSampleBtn ||
    !liveStatusEl ||
    !snippetCodeEl
  ) {
    return;
  }

  const styleButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-style]"),
  );
  const themeButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-theme-opt]"),
  );
  const bgButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-bg]"),
  );
  const showButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-show]"),
  );
  const swatchButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-accent-swatch]"),
  );
  const sampleButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-sample-state]"),
  );
  const snippetTabs = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-snippet-tab]"),
  );

  let username = usernameInput.value || "gaben";
  let style: BadgeStyle = "card";
  let theme: BadgeThemeName = "dark";
  let bg: BadgeBg = "grid";
  let show: Set<ShowField> = defaultShowFields("card");
  let accentRaw = accentInput.value || "";
  let label = labelInput.value || "Steam";
  let sampleState: SampleKey = "in-game";
  let activeTab: SnippetTabKey = "markdown";
  let mode: "sample" | "live" = "sample";
  let showMinHint = false;
  let liveBlobUrl: string | null = null;
  let activeFetchController: AbortController | null = null;

  function currentOptions(): BadgeOptions {
    return {
      style,
      theme,
      bg,
      show: new Set(show),
      accent: parseCustomAccent(accentRaw) ?? "",
      label: label.trim() || "Steam",
    };
  }

  function revokeLiveBlob(): void {
    if (liveBlobUrl) {
      URL.revokeObjectURL(liveBlobUrl);
      liveBlobUrl = null;
    }
  }

  function cancelLiveFetch(): void {
    if (activeFetchController) {
      activeFetchController.abort();
      activeFetchController = null;
    }
    loadLiveBtn!.disabled = false;
    loadLiveBtn!.removeAttribute("aria-busy");
    loadLiveBtn!.textContent = "Load live";
  }

  function setStatus(tone: StatusTone, message: string): void {
    liveStatusEl!.setAttribute("data-tone", tone);
    liveStatusEl!.textContent = message;
  }

  function applyPreviewDimensions(width: number | null, height: number): void {
    if (width !== null) {
      previewImg!.setAttribute("width", String(width));
    } else {
      previewImg!.removeAttribute("width");
    }
    previewImg!.setAttribute("height", String(height));
  }

  function renderSamplePreview(statusMessage?: string): void {
    cancelLiveFetch();
    revokeLiveBlob();
    mode = "sample";
    resetSampleBtn!.hidden = true;

    const opts = currentOptions();
    const profile = SAMPLE_PROFILES[sampleState];
    const svg = renderBadgeSvg(profile, opts);
    const dims = extractSvgDimensions(svg, opts.style);

    previewImg!.src = svgToDataUri(svg);
    previewImg!.alt = `${profile.display_name} (${sampleState}) sample Steam profile badge`;
    applyPreviewDimensions(dims.width, dims.height);
    if (previewMetaEl) {
      const dimText = dims.width !== null ? `${dims.width}×${dims.height}` : `AUTO×${dims.height}`;
      previewMetaEl.textContent = `${opts.style.toUpperCase()} · ${dimText} · ${opts.theme.toUpperCase()} · ${sampleState.toUpperCase()}`;
    }

    setStatus("idle", statusMessage ?? "");
  }

  function updateControls(): void {
    const supported = FIELD_SUPPORT[style];
    const validAccent = parseCustomAccent(accentRaw);
    const hasInvalidAccent = accentRaw.trim() !== "" && validAccent === undefined;

    for (const btn of styleButtons) {
      btn.setAttribute("aria-pressed", btn.dataset.style === style ? "true" : "false");
    }

    for (const btn of themeButtons) {
      btn.setAttribute(
        "aria-pressed",
        btn.dataset.themeOpt === theme ? "true" : "false",
      );
    }

    const bgDisabled = style === "shield";
    for (const btn of bgButtons) {
      btn.disabled = bgDisabled;
      btn.setAttribute(
        "aria-pressed",
        !bgDisabled && btn.dataset.bg === bg ? "true" : "false",
      );
    }

    const checkedShowCount = activeShowCount(style, show);
    for (const btn of showButtons) {
      const field = btn.dataset.show as ShowField | undefined;
      if (!field) continue;
      const isSupported = supported.has(field);
      const isChecked = isSupported && show.has(field);
      btn.disabled = !isSupported;
      btn.setAttribute("aria-pressed", isChecked ? "true" : "false");
      if (isChecked && checkedShowCount <= 1) {
        btn.setAttribute("aria-disabled", "true");
      } else {
        btn.removeAttribute("aria-disabled");
      }
    }

    if (showHintEl) {
      showHintEl.hidden = !showMinHint;
    }

    if (bgRow) {
      bgRow.hidden = style === "shield";
    }
    if (labelRow) {
      labelRow.hidden = style !== "shield";
    }
    labelInput!.disabled = style !== "shield";

    for (const btn of swatchButtons) {
      const swatchHex = btn.dataset.accentSwatch ?? "";
      btn.setAttribute(
        "aria-pressed",
        validAccent !== undefined && validAccent === swatchHex ? "true" : "false",
      );
    }

    if (accentResetBtn) {
      accentResetBtn.disabled = accentRaw.trim() === "";
    }

    if (accentErrorEl) {
      accentErrorEl.hidden = !hasInvalidAccent;
    }
    if (hasInvalidAccent) {
      accentInput!.setAttribute("aria-invalid", "true");
    } else {
      accentInput!.removeAttribute("aria-invalid");
    }

    for (const btn of sampleButtons) {
      const key = btn.dataset.sampleState as SampleKey | undefined;
      btn.setAttribute(
        "aria-pressed",
        mode === "sample" && key === sampleState ? "true" : "false",
      );
    }
  }

  function updateSnippets(): void {
    const snippets = buildSnippets(resolveOrigin(), username, currentOptions());
    snippetCodeEl!.textContent = snippets[activeTab];

    const tabLabel = TAB_LABELS[activeTab];
    if (snippetLabelEl) {
      snippetLabelEl.textContent = tabLabel;
    }
    if (snippetCopyBtn) {
      snippetCopyBtn.setAttribute("aria-label", `Copy ${tabLabel} snippet`);
    }

    for (const tab of snippetTabs) {
      const isActive = tab.dataset.snippetTab === activeTab;
      tab.setAttribute("aria-selected", isActive ? "true" : "false");
      tab.tabIndex = isActive ? 0 : -1;
    }
  }

  function syncAll(statusMessage?: string): void {
    renderSamplePreview(statusMessage);
    updateControls();
    updateSnippets();
  }

  async function loadLiveProfile(): Promise<void> {
    cancelLiveFetch();
    const controller = new AbortController();
    activeFetchController = controller;

    const cleanUser = username.trim() || "gaben";
    const encodedUser = encodeURIComponent(cleanUser);
    const opts = currentOptions();
    const query = buildBadgeQuery(opts, false);
    const endpoint = query ? `/v1/${encodedUser}?${query}` : `/v1/${encodedUser}`;

    loadLiveBtn!.disabled = true;
    loadLiveBtn!.setAttribute("aria-busy", "true");
    loadLiveBtn!.textContent = "Loading...";
    setStatus("loading", `Loading live Steam profile for "${cleanUser}"...`);

    try {
      const response = await fetch(endpoint, {
        headers: { Accept: "image/svg+xml" },
        signal: controller.signal,
      });

      if (!response.ok) {
        setStatus("error", errorMessageForStatus(response.status));
        return;
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (!contentType.includes("image/svg+xml")) {
        setStatus(
          "error",
          "Unexpected response format (expected image/svg+xml). Verify the SteamTag API Worker is running.",
        );
        return;
      }

      const svgText = await response.text();
      if (!svgText.trim()) {
        setStatus(
          "error",
          "Received an empty SVG response from the API. Try loading again.",
        );
        return;
      }

      if (controller.signal.aborted) {
        return;
      }

      revokeLiveBlob();
      const blob = new Blob([svgText], { type: "image/svg+xml" });
      liveBlobUrl = URL.createObjectURL(blob);

      const dims = extractSvgDimensions(svgText, opts.style);
      previewImg!.src = liveBlobUrl;
      previewImg!.alt = `${cleanUser} live Steam profile badge`;
      applyPreviewDimensions(dims.width, dims.height);
      if (previewMetaEl) {
        const dimText = dims.width !== null ? `${dims.width}×${dims.height}` : `AUTO×${dims.height}`;
        previewMetaEl.textContent = `${opts.style.toUpperCase()} · ${dimText} · ${opts.theme.toUpperCase()} · LIVE`;
      }

      mode = "live";
      resetSampleBtn!.hidden = false;
      updateControls();
      setStatus("success", `Showing live SVG for "${cleanUser}" from ${endpoint}.`);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setStatus(
        "error",
        "Network error while fetching live profile. Check your connection or local server and try again.",
      );
    } finally {
      if (activeFetchController === controller) {
        activeFetchController = null;
        loadLiveBtn!.disabled = false;
        loadLiveBtn!.removeAttribute("aria-busy");
        loadLiveBtn!.textContent = "Load live";
      }
    }
  }

  usernameInput.addEventListener("input", () => {
    username = usernameInput.value;
    if (mode === "live") {
      renderSamplePreview(
        "Username changed. Preview returned to sample; click Load live profile to fetch.",
      );
      updateControls();
    }
    updateSnippets();
  });

  labelInput.addEventListener("input", () => {
    label = labelInput.value;
    syncAll();
  });

  accentInput.addEventListener("input", () => {
    accentRaw = accentInput.value;
    syncAll();
  });

  for (const btn of styleButtons) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.style as BadgeStyle | undefined;
      if (!next || next === style) return;
      style = next;
      show = defaultShowFields(next);
      showMinHint = false;
      syncAll();
    });
  }

  for (const btn of themeButtons) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.themeOpt as BadgeThemeName | undefined;
      if (!next || next === theme) return;
      theme = next;
      syncAll();
    });
  }

  for (const btn of bgButtons) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.bg as BadgeBg | undefined;
      if (!next || next === bg || style === "shield") return;
      bg = next;
      syncAll();
    });
  }

  for (const btn of showButtons) {
    btn.addEventListener("click", () => {
      const field = btn.dataset.show as ShowField | undefined;
      if (!field || !FIELD_SUPPORT[style].has(field)) return;
      const result = toggleShowField(style, show, field);
      if (result.blockedLast) {
        showMinHint = true;
        updateControls();
        return;
      }
      show = result.next;
      showMinHint = false;
      syncAll();
    });
  }

  for (const btn of swatchButtons) {
    btn.addEventListener("click", () => {
      const hex = btn.dataset.accentSwatch;
      if (!hex) return;
      accentRaw = hex;
      accentInput.value = hex;
      syncAll();
    });
  }

  accentResetBtn?.addEventListener("click", () => {
    accentRaw = "";
    accentInput.value = "";
    syncAll();
  });

  for (const btn of sampleButtons) {
    btn.addEventListener("click", () => {
      const key = btn.dataset.sampleState as SampleKey | undefined;
      if (!key) return;
      sampleState = key;
      syncAll();
    });
  }

  loadLiveBtn.addEventListener("click", () => {
    void loadLiveProfile();
  });

  resetSampleBtn.addEventListener("click", () => {
    syncAll();
  });

  for (const [index, tab] of snippetTabs.entries()) {
    tab.addEventListener("click", () => {
      const key = tab.dataset.snippetTab as SnippetTabKey | undefined;
      if (!key) return;
      activeTab = key;
      updateSnippets();
    });

    tab.addEventListener("keydown", (ev) => {
      let targetIndex = -1;
      if (ev.key === "ArrowRight") {
        targetIndex = (index + 1) % snippetTabs.length;
      } else if (ev.key === "ArrowLeft") {
        targetIndex = (index - 1 + snippetTabs.length) % snippetTabs.length;
      } else if (ev.key === "Home") {
        targetIndex = 0;
      } else if (ev.key === "End") {
        targetIndex = snippetTabs.length - 1;
      }
      if (targetIndex >= 0) {
        ev.preventDefault();
        const nextTab = snippetTabs[targetIndex];
        if (nextTab) {
          const key = nextTab.dataset.snippetTab as SnippetTabKey | undefined;
          if (key) {
            activeTab = key;
            updateSnippets();
            nextTab.focus();
          }
        }
      }
    });
  }

  window.addEventListener("pagehide", revokeLiveBlob);

  updateControls();
  updateSnippets();
}

initBadgeCustomizer();
