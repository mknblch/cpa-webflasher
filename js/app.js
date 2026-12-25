import {
  ESPLoader,
  Transport,
  parseIntelHex,
} from "../vendor/esptool-js-0.7.1.bundle.js";
import {
  detectEnvironment,
  requestPort,
  selectTransportMode,
} from "./usb-serial.js";
import {
  CPA_APP_OFFSET,
  formatBytes,
  formatHex,
  inspectBinary,
  sha256Hex,
} from "./esp-image.js";

const FIRMWARE_CACHE_NAME = "cpa-firmware-v1";
const MANIFEST_URL = "./firmware/manifest.json";
const MAX_CONSOLE_LINES = 1500;
const IDF_LOG_LEVEL_RE = /^(I|W|E) \([\d.: -]+\)/;

const $ = (id) => document.getElementById(id);

const els = {
  envTransportBadge: $("envTransportBadge"),
  installPwaButton: $("installPwaButton"),
  platformBanner: $("platformBanner"),
  platformBannerTitle: $("platformBannerTitle"),
  platformBannerMessage: $("platformBannerMessage"),

  tabFlashButton: $("tabFlashButton"),
  tabConsoleButton: $("tabConsoleButton"),
  panelFlash: $("panelFlash"),
  panelConsole: $("panelConsole"),

  sourceLocalButton: $("sourceLocalButton"),
  sourcePublishedButton: $("sourcePublishedButton"),
  localSourcePane: $("localSourcePane"),
  publishedSourcePane: $("publishedSourcePane"),
  fileDropZone: $("fileDropZone"),
  localFileInput: $("localFileInput"),

  inspectorCard: $("inspectorCard"),
  inspectorKindTag: $("inspectorKindTag"),
  inspectorFileName: $("inspectorFileName"),
  inspectorFileSize: $("inspectorFileSize"),
  inspectorChip: $("inspectorChip"),
  inspectorOffset: $("inspectorOffset"),
  inspectorProject: $("inspectorProject"),
  inspectorBuildTime: $("inspectorBuildTime"),
  inspectorStorageNote: $("inspectorStorageNote"),
  inspectorWarnings: $("inspectorWarnings"),
  inspectorPartitionsDetails: $("inspectorPartitionsDetails"),
  inspectorPartitionCount: $("inspectorPartitionCount"),
  inspectorPartitionRows: $("inspectorPartitionRows"),

  customRowsDetails: $("customRowsDetails"),
  queueCount: $("queueCount"),
  addBinRowButton: $("addBinRowButton"),
  clearQueueButton: $("clearQueueButton"),
  customRowsContainer: $("customRowsContainer"),

  publishedEmptyState: $("publishedEmptyState"),
  switchToLocalButton: $("switchToLocalButton"),
  publishedReadyState: $("publishedReadyState"),
  publishedBuildSelect: $("publishedBuildSelect"),
  presetAppOnlyButton: $("presetAppOnlyButton"),
  presetMergedButton: $("presetMergedButton"),
  publishedVersion: $("publishedVersion"),
  publishedSize: $("publishedSize"),
  publishedSha: $("publishedSha"),
  publishedCacheStatus: $("publishedCacheStatus"),
  cacheOfflineButton: $("cacheOfflineButton"),

  connectDeviceButton: $("connectDeviceButton"),
  disconnectDeviceButton: $("disconnectDeviceButton"),
  deviceInfoCard: $("deviceInfoCard"),
  connectedChip: $("connectedChip"),
  connectedMac: $("connectedMac"),
  connectedFlashSize: $("connectedFlashSize"),
  connectedTransport: $("connectedTransport"),
  downloadGuideDetails: $("downloadGuideDetails"),
  advancedOptionsDetails: $("advancedOptionsDetails"),

  transportModeSelect: $("transportModeSelect"),
  resetModeSelect: $("resetModeSelect"),
  flashBaudSelect: $("flashBaudSelect"),
  eraseAllCheckbox: $("eraseAllCheckbox"),
  allowNonS3Checkbox: $("allowNonS3Checkbox"),

  flashButton: $("flashButton"),
  eraseChipButton: $("eraseChipButton"),
  progressArea: $("progressArea"),
  progressStatusText: $("progressStatusText"),
  wakeLockBadge: $("wakeLockBadge"),
  flashProgressBar: $("flashProgressBar"),
  flashProgressFill: $("flashProgressFill"),
  progressPercent: $("progressPercent"),
  progressBytes: $("progressBytes"),
  progressSpeed: $("progressSpeed"),
  progressElapsed: $("progressElapsed"),

  flashResultCard: $("flashResultCard"),
  flashResultTitle: $("flashResultTitle"),
  flashResultMessage: $("flashResultMessage"),
  openConsoleAfterFlashButton: $("openConsoleAfterFlashButton"),

  flashLogDetails: $("flashLogDetails"),
  copyFlashLogButton: $("copyFlashLogButton"),
  clearFlashLogButton: $("clearFlashLogButton"),
  flashLogOutput: $("flashLogOutput"),

  consoleBaudSelect: $("consoleBaudSelect"),
  consoleConnectButton: $("consoleConnectButton"),
  consoleDisconnectButton: $("consoleDisconnectButton"),
  consoleResetButton: $("consoleResetButton"),
  consoleAutoScrollCheckbox: $("consoleAutoScrollCheckbox"),
  consoleCopyButton: $("consoleCopyButton"),
  consoleClearButton: $("consoleClearButton"),
  consoleOutput: $("consoleOutput"),

  swStatusText: $("swStatusText"),
};

const state = {
  sourceMode: "local",
  publishedPreset: "app",
  manifest: null,
  queue: [],
  nextRowId: 1,
  deferredInstallPrompt: null,
  isBusy: false,

  flasher: {
    port: null,
    transport: null,
    loader: null,
    chipName: "",
    transportKind: "",
    driverName: "",
  },

  console: {
    port: null,
    transport: null,
    closed: true,
    lineBuffer: "",
    textLog: "",
  },
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appendFlashLog(text) {
  els.flashLogOutput.textContent += text;
  els.flashLogOutput.scrollTop = els.flashLogOutput.scrollHeight;
}

const flashTerminal = {
  clean() {
    els.flashLogOutput.textContent = "";
  },
  writeLine(line) {
    appendFlashLog(`${line}\n`);
  },
  write(data) {
    appendFlashLog(data);
  },
};

function showFlashResult(kind, title, message, showConsoleCta = false) {
  els.flashResultCard.hidden = false;
  els.flashResultCard.classList.toggle("is-error", kind === "error");
  els.flashResultTitle.textContent = title;
  els.flashResultMessage.textContent = message;
  els.openConsoleAfterFlashButton.hidden = !showConsoleCta;
}

function hideFlashResult() {
  els.flashResultCard.hidden = true;
}

function parseHexOffset(raw) {
  if (typeof raw !== "string") return NaN;
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  if (/^0x[0-9a-f]+$/i.test(trimmed)) {
    return Number.parseInt(trimmed, 16);
  }
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  return NaN;
}

function hasValidFirmwareReady() {
  if (state.sourceMode === "local") {
    return state.queue.some((item) => item.data instanceof Uint8Array && item.data.byteLength > 0);
  }
  const parts = getSelectedPublishedParts();
  return parts.length > 0;
}

function updateActionStates() {
  const connected = Boolean(state.flasher.loader);
  const readyToFlash = connected && !state.isBusy && hasValidFirmwareReady();
  els.flashButton.disabled = !readyToFlash;
  els.eraseChipButton.disabled = !connected || state.isBusy;
  els.connectDeviceButton.disabled = state.isBusy;
  els.disconnectDeviceButton.disabled = state.isBusy;
  els.connectDeviceButton.hidden = connected;
  els.disconnectDeviceButton.hidden = !connected;
}

function updateEnvironmentUI() {
  const env = detectEnvironment();
  const mode = selectTransportMode(els.transportModeSelect.value);

  if (!env.isSecureContext) {
    els.envTransportBadge.textContent = "HTTPS Required";
    els.envTransportBadge.className = "status-badge is-danger";
    els.platformBanner.hidden = false;
    els.platformBanner.classList.add("is-danger");
    els.platformBannerTitle.textContent = "Secure Context (HTTPS) Required";
    els.platformBannerMessage.textContent =
      "WebUSB and Web Serial only work over HTTPS (or http://localhost). Serve this page via HTTPS (e.g. GitHub Pages, Tailscale Serve, or Caddy) before connecting from a phone.";
    return;
  }

  if (env.isIOS) {
    els.envTransportBadge.textContent = "iOS Unsupported";
    els.envTransportBadge.className = "status-badge is-danger";
    els.platformBanner.hidden = false;
    els.platformBanner.classList.add("is-danger");
    els.platformBannerTitle.textContent = "USB Flashing Not Available on iPhone / iPad";
    els.platformBannerMessage.textContent =
      "Apple WebKit on iOS/iPadOS blocks both WebUSB and Web Serial in every browser. Use Android Chrome with a USB-C OTG cable, a desktop Chromium browser, or M5Launcher / microSD on the Cardputer.";
    els.connectDeviceButton.disabled = true;
    els.consoleConnectButton.disabled = true;
    return;
  }

  if (mode === "webusb") {
    els.envTransportBadge.textContent = env.isAndroid ? "Android WebUSB Ready" : "WebUSB Ready";
    els.envTransportBadge.className = "status-badge is-ok";
    els.platformBanner.hidden = true;
    if (env.isAndroid) {
      els.downloadGuideDetails.open = true;
    }
  } else if (mode === "webserial") {
    els.envTransportBadge.textContent = "Web Serial Ready";
    els.envTransportBadge.className = "status-badge is-ok";
    els.platformBanner.hidden = true;
  } else {
    els.envTransportBadge.textContent = "Unsupported Browser";
    els.envTransportBadge.className = "status-badge is-warn";
    els.platformBanner.hidden = false;
    els.platformBanner.classList.remove("is-danger");
    els.platformBannerTitle.textContent = "Unsupported Browser for USB Flashing";
    els.platformBannerMessage.textContent =
      "This browser does not expose Web Serial or WebUSB (for example Firefox). Open this page in Google Chrome on Android or Chrome/Edge on desktop.";
  }

  if (!env.hasWebSerial) {
    const webserialOpt = els.transportModeSelect.querySelector('option[value="webserial"]');
    if (webserialOpt) webserialOpt.disabled = true;
  }
  if (!env.hasWebUsb) {
    const webusbOpt = els.transportModeSelect.querySelector('option[value="webusb"]');
    if (webusbOpt) webusbOpt.disabled = true;
  }
}

function switchTab(tab) {
  const isFlash = tab === "flash";
  els.tabFlashButton.classList.toggle("is-active", isFlash);
  els.tabFlashButton.setAttribute("aria-selected", String(isFlash));
  els.tabConsoleButton.classList.toggle("is-active", !isFlash);
  els.tabConsoleButton.setAttribute("aria-selected", String(!isFlash));
  els.panelFlash.hidden = !isFlash;
  els.panelConsole.hidden = isFlash;
}

function setSourceMode(mode) {
  state.sourceMode = mode;
  const isLocal = mode === "local";
  els.sourceLocalButton.classList.toggle("is-active", isLocal);
  els.sourceLocalButton.setAttribute("aria-pressed", String(isLocal));
  els.sourcePublishedButton.classList.toggle("is-active", !isLocal);
  els.sourcePublishedButton.setAttribute("aria-pressed", String(!isLocal));
  els.localSourcePane.hidden = !isLocal;
  els.publishedSourcePane.hidden = isLocal;
  updateActionStates();
}

function renderInspector(inspection, overrideOffset = null) {
  if (!inspection) {
    els.inspectorCard.hidden = true;
    return;
  }

  els.inspectorCard.hidden = false;
  els.inspectorFileName.textContent = inspection.fileName || "firmware.bin";
  els.inspectorFileSize.textContent = formatBytes(inspection.size);

  const kindMeta = {
    app: { label: "App Only", cls: "is-ok" },
    merged: { label: "Merged Image", cls: "is-warn" },
    unknown: { label: "Unrecognized", cls: "is-danger" },
  }[inspection.kind] ?? { label: "Binary", cls: "" };

  els.inspectorKindTag.textContent = kindMeta.label;
  els.inspectorKindTag.className = `tag ${kindMeta.cls}`;

  const chipSuffix = inspection.header
    ? `${inspection.chipName} (${inspection.header.spiMode} · ${inspection.header.spiSize})`
    : "Not detected";
  els.inspectorChip.textContent = chipSuffix;

  const targetOffset = overrideOffset ?? inspection.recommendedOffset;
  els.inspectorOffset.textContent = formatHex(targetOffset);

  if (inspection.appDesc) {
    const project = inspection.appDesc.projectName || "cpa";
    const version = inspection.appDesc.version || "—";
    els.inspectorProject.textContent = `${project} · ${version}`;
    const stamp = [inspection.appDesc.compileDate, inspection.appDesc.compileTime]
      .filter(Boolean)
      .join(" ");
    els.inspectorBuildTime.textContent = stamp || inspection.appDesc.idfVersion || "—";
  } else {
    els.inspectorProject.textContent = "—";
    els.inspectorBuildTime.textContent = "—";
  }

  els.inspectorStorageNote.textContent = inspection.notes.join(" ");
  els.inspectorStorageNote.className = `note-line ${inspection.preservesStorage ? "" : "is-warn"}`;

  if (inspection.warnings.length > 0) {
    els.inspectorWarnings.hidden = false;
    els.inspectorWarnings.innerHTML = "";
    for (const warning of inspection.warnings) {
      const div = document.createElement("div");
      div.className = "warning-item";
      div.textContent = warning;
      els.inspectorWarnings.appendChild(div);
    }
  } else {
    els.inspectorWarnings.hidden = true;
    els.inspectorWarnings.innerHTML = "";
  }

  if (inspection.partitions.length > 0) {
    els.inspectorPartitionsDetails.hidden = false;
    els.inspectorPartitionCount.textContent = String(inspection.partitions.length);
    els.inspectorPartitionRows.innerHTML = "";
    for (const part of inspection.partitions) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${escapeHtml(part.name || "—")}</td>
        <td>${escapeHtml(part.type)}/${escapeHtml(part.subtype)}</td>
        <td>${formatHex(part.offset)}</td>
        <td>${formatBytes(part.size)}</td>
      `;
      els.inspectorPartitionRows.appendChild(tr);
    }
  } else {
    els.inspectorPartitionsDetails.hidden = true;
    els.inspectorPartitionRows.innerHTML = "";
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderCustomQueue() {
  els.queueCount.textContent = String(state.queue.length);
  els.customRowsContainer.innerHTML = "";

  for (const item of state.queue) {
    const row = document.createElement("div");
    row.className = "queue-row";

    const addrInput = document.createElement("input");
    addrInput.type = "text";
    addrInput.className = "input-control mono";
    addrInput.value = formatHex(item.address);
    addrInput.setAttribute("aria-label", "Flash offset");
    addrInput.addEventListener("change", () => {
      const parsed = parseHexOffset(addrInput.value);
      if (!Number.isNaN(parsed)) {
        item.address = parsed;
        addrInput.value = formatHex(parsed);
        if (state.queue.length === 1 && item.inspection) {
          renderInspector(item.inspection, item.address);
        }
      } else {
        addrInput.value = formatHex(item.address);
      }
      updateActionStates();
    });

    const fileWrap = document.createElement("div");
    fileWrap.className = "queue-row-file";

    const pickLabel = document.createElement("label");
    pickLabel.className = "btn btn-secondary btn-compact";
    pickLabel.textContent = item.data ? "Replace" : "Pick .bin";

    const hiddenInput = document.createElement("input");
    hiddenInput.type = "file";
    hiddenInput.accept = ".bin,application/octet-stream";
    hiddenInput.className = "visually-hidden";
    hiddenInput.addEventListener("change", async () => {
      const file = hiddenInput.files?.[0];
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const inspection = inspectBinary(bytes, file.name);
      item.fileName = file.name;
      item.data = bytes;
      item.inspection = inspection;
      if (!item.manualOffset) {
        item.address = inspection.recommendedOffset;
      }
      renderCustomQueue();
      if (state.queue.length === 1) {
        renderInspector(inspection, item.address);
      }
      updateActionStates();
    });
    pickLabel.appendChild(hiddenInput);

    const nameSpan = document.createElement("span");
    nameSpan.className = "queue-row-name mono muted";
    nameSpan.textContent = item.data
      ? `${item.fileName} (${formatBytes(item.data.byteLength)})`
      : "No file selected";

    fileWrap.append(pickLabel, nameSpan);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-ghost btn-compact";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", () => {
      state.queue = state.queue.filter((q) => q.id !== item.id);
      renderCustomQueue();
      if (state.queue.length === 1 && state.queue[0].inspection) {
        renderInspector(state.queue[0].inspection, state.queue[0].address);
      } else if (state.queue.length === 0) {
        renderInspector(null);
      }
      updateActionStates();
    });

    addrInput.addEventListener("input", () => {
      item.manualOffset = true;
    });

    row.append(addrInput, fileWrap, removeBtn);
    els.customRowsContainer.appendChild(row);
  }
}

async function handleLocalFile(file) {
  if (!file) return;
  hideFlashResult();
  const lower = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (lower.endsWith(".hex")) {
    let segments;
    try {
      segments = parseIntelHex(bytes);
    } catch (err) {
      showFlashResult("error", "Invalid HEX File", err?.message || String(err));
      return;
    }
    if (!segments || segments.length === 0) {
      showFlashResult("error", "Invalid HEX File", "Intel HEX file contains no data segments.");
      return;
    }
    state.queue = segments.map((seg) => ({
      id: state.nextRowId++,
      address: seg.address,
      fileName: file.name,
      data: seg.data,
      inspection: inspectBinary(seg.data, file.name),
      manualOffset: true,
    }));
    renderCustomQueue();
    renderInspector(state.queue[0].inspection, state.queue[0].address);
    els.customRowsDetails.open = true;
    updateActionStates();
    return;
  }

  const inspection = inspectBinary(bytes, file.name);
  state.queue = [
    {
      id: state.nextRowId++,
      address: inspection.recommendedOffset,
      fileName: file.name,
      data: bytes,
      inspection,
      manualOffset: false,
    },
  ];
  renderCustomQueue();
  renderInspector(inspection, inspection.recommendedOffset);
  updateActionStates();
}

function getSelectedPublishedBuild() {
  const builds = state.manifest?.builds ?? [];
  const selectedId = els.publishedBuildSelect.value;
  return builds.find((b) => b.id === selectedId) ?? builds[0] ?? null;
}

function getSelectedPublishedParts() {
  const build = getSelectedPublishedBuild();
  if (!build) return [];
  const preset = build.presets?.[state.publishedPreset];
  if (preset?.parts?.length) {
    return preset.parts;
  }
  const fallback = build.presets?.app ?? build.presets?.merged;
  return fallback?.parts ?? [];
}

function resolveFirmwareUrl(partPath) {
  return new URL(partPath, new URL(MANIFEST_URL, window.location.href)).toString();
}

async function refreshPublishedCacheStatus() {
  const parts = getSelectedPublishedParts();
  if (parts.length === 0) {
    els.publishedCacheStatus.textContent = "—";
    els.cacheOfflineButton.disabled = true;
    return;
  }
  els.cacheOfflineButton.disabled = false;
  if (!("caches" in window)) {
    els.publishedCacheStatus.textContent = "Unavailable";
    return;
  }
  try {
    const cache = await caches.open(FIRMWARE_CACHE_NAME);
    const matches = await Promise.all(
      parts.map((part) => cache.match(resolveFirmwareUrl(part.path))),
    );
    els.publishedCacheStatus.textContent = matches.every(Boolean)
      ? "Cached offline"
      : "Online only";
  } catch {
    els.publishedCacheStatus.textContent = "Unknown";
  }
}

function renderPublishedSelection() {
  const build = getSelectedPublishedBuild();
  if (!build) {
    els.publishedEmptyState.hidden = false;
    els.publishedReadyState.hidden = true;
    updateActionStates();
    return;
  }

  els.publishedEmptyState.hidden = true;
  els.publishedReadyState.hidden = false;

  const hasApp = Boolean(build.presets?.app?.parts?.length);
  const hasMerged = Boolean(build.presets?.merged?.parts?.length);
  els.presetAppOnlyButton.disabled = !hasApp;
  els.presetMergedButton.disabled = !hasMerged;

  if (state.publishedPreset === "app" && !hasApp && hasMerged) {
    state.publishedPreset = "merged";
  } else if (state.publishedPreset === "merged" && !hasMerged && hasApp) {
    state.publishedPreset = "app";
  }

  const isApp = state.publishedPreset === "app";
  els.presetAppOnlyButton.classList.toggle("is-active", isApp);
  els.presetAppOnlyButton.setAttribute("aria-pressed", String(isApp));
  els.presetMergedButton.classList.toggle("is-active", !isApp);
  els.presetMergedButton.setAttribute("aria-pressed", String(!isApp));

  const parts = getSelectedPublishedParts();
  const totalBytes = parts.reduce((acc, p) => acc + (Number(p.size) || 0), 0);
  const sha = parts[0]?.sha256 ? `${parts[0].sha256.slice(0, 12)}…` : "—";

  els.publishedVersion.textContent = build.version || build.name || build.id;
  els.publishedSize.textContent = totalBytes > 0 ? formatBytes(totalBytes) : "—";
  els.publishedSha.textContent = sha;

  refreshPublishedCacheStatus();
  updateActionStates();
}

async function loadManifest() {
  try {
    const resp = await fetch(MANIFEST_URL, { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    state.manifest = await resp.json();
  } catch {
    if ("caches" in window) {
      const cached = await caches.match(new URL(MANIFEST_URL, window.location.href).toString());
      if (cached) {
        state.manifest = await cached.json();
      }
    }
  }

  const builds = state.manifest?.builds ?? [];
  els.publishedBuildSelect.innerHTML = "";
  for (const build of builds) {
    const opt = document.createElement("option");
    opt.value = build.id;
    opt.textContent = build.name || build.version || build.id;
    els.publishedBuildSelect.appendChild(opt);
  }
  if (builds.length > 0 && state.queue.length === 0) {
    setSourceMode("published");
  }
  renderPublishedSelection();
}

async function fetchPublishedPart(part) {
  const url = resolveFirmwareUrl(part.path);
  let resp = null;
  let fromCache = false;
  let cache = null;

  if ("caches" in window) {
    cache = await caches.open(FIRMWARE_CACHE_NAME);
    const cached = await cache.match(url);
    if (cached) {
      resp = cached;
      fromCache = true;
    }
  }

  if (!resp) {
    resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to download ${part.path} (HTTP ${resp.status})`);
    }
  }

  let bytes = new Uint8Array(await resp.arrayBuffer());
  if (part.sha256) {
    let actualSha = await sha256Hex(bytes);
    if (actualSha.toLowerCase() !== part.sha256.toLowerCase() && fromCache) {
      if (cache) {
        await cache.delete(url);
      }
      resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) {
        throw new Error(`Failed to re-download ${part.path} (HTTP ${resp.status})`);
      }
      bytes = new Uint8Array(await resp.arrayBuffer());
      actualSha = await sha256Hex(bytes);
    }
    if (actualSha.toLowerCase() !== part.sha256.toLowerCase()) {
      throw new Error(
        `SHA-256 mismatch for ${part.path}: expected ${part.sha256.slice(0, 12)}, got ${actualSha.slice(0, 12)}`,
      );
    }
  }

  const address = parseHexOffset(String(part.offset ?? "0x10000"));
  if (Number.isNaN(address)) {
    throw new Error(`Invalid offset in manifest for ${part.path}`);
  }
  return { address, data: bytes, fileName: part.path };
}

async function cachePublishedOffline() {
  const parts = getSelectedPublishedParts();
  if (parts.length === 0 || !("caches" in window)) return;
  els.cacheOfflineButton.disabled = true;
  els.cacheOfflineButton.textContent = "Caching…";
  try {
    const cache = await caches.open(FIRMWARE_CACHE_NAME);
    for (const part of parts) {
      const url = resolveFirmwareUrl(part.path);
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) {
        throw new Error(`Failed to fetch ${part.path} (${resp.status})`);
      }
      const clone = resp.clone();
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (part.sha256) {
        const digest = await sha256Hex(bytes);
        if (digest.toLowerCase() !== part.sha256.toLowerCase()) {
          throw new Error(`Checksum mismatch while caching ${part.path}`);
        }
      }
      await cache.put(url, clone);
    }
    if (state.manifest) {
      const manifestResp = new Response(JSON.stringify(state.manifest), {
        headers: { "Content-Type": "application/json" },
      });
      await cache.put(new URL(MANIFEST_URL, window.location.href).toString(), manifestResp);
    }
    els.publishedCacheStatus.textContent = "Cached offline";
  } catch (err) {
    showFlashResult("error", "Offline Cache Failed", err.message || String(err));
  } finally {
    els.cacheOfflineButton.textContent = "Cache Offline";
    refreshPublishedCacheStatus();
  }
}

async function disconnectFlasher() {
  const { transport, port } = state.flasher;
  state.flasher = {
    port: null,
    transport: null,
    loader: null,
    chipName: "",
    transportKind: "",
    driverName: "",
  };
  els.deviceInfoCard.hidden = true;

  if (transport) {
    await transport.disconnect().catch(() => undefined);
  } else if (port) {
    await port.close?.().catch(() => undefined);
  }
  updateActionStates();
}

async function connectFlasher() {
  if (state.isBusy) return;
  hideFlashResult();

  if (!state.console.closed) {
    await disconnectConsole();
  }

  let picked;
  try {
    // Call requestPort immediately inside click gesture before any unrelated await.
    picked = await requestPort(els.transportModeSelect.value);
  } catch (err) {
    if (err?.name === "NotFoundError") {
      return;
    }
    els.downloadGuideDetails.open = true;
    showFlashResult("error", "USB Selection Failed", err.message || String(err));
    return;
  }

  state.isBusy = true;
  updateActionStates();
  els.flashLogDetails.open = true;
  flashTerminal.clean();
  flashTerminal.writeLine(`[USB] Selected ${picked.deviceLabel} via ${picked.driverName}`);

  const baudrate = Number.parseInt(els.flashBaudSelect.value, 10) || 115200;
  const resetMode = els.resetModeSelect.value || "default_reset";
  const transport = new Transport(picked.port, false);

  state.flasher.port = picked.port;
  state.flasher.transport = transport;
  state.flasher.transportKind = picked.transportKind;
  state.flasher.driverName = picked.driverName;

  try {
    const loader = new ESPLoader({
      transport,
      baudrate,
      romBaudrate: 115200,
      terminal: flashTerminal,
      debugLogging: false,
    });

    const chipDescription = await loader.main(resetMode);
    const chipName = loader.chip?.CHIP_NAME || "ESP32";
    let mac = "—";
    let flashSize = "—";
    try {
      if (loader.chip?.readMac) {
        mac = await loader.chip.readMac(loader);
      }
    } catch {
      // Ignore in Secure Download Mode
    }
    try {
      flashSize = (await loader.detectFlashSize?.()) || "—";
    } catch {
      // Ignore flash size detection failure
    }

    state.flasher.loader = loader;
    state.flasher.chipName = chipName;

    els.deviceInfoCard.hidden = false;
    els.connectedChip.textContent = chipDescription || chipName;
    els.connectedMac.textContent = mac;
    els.connectedFlashSize.textContent = flashSize;
    els.connectedTransport.textContent = `${picked.driverName}`;

    if (chipName !== "ESP32-S3") {
      showFlashResult(
        "error",
        `Unexpected Chip: ${chipName}`,
        "Cardputer ADV uses ESP32-S3. Check that you connected the right board before flashing.",
      );
    }
  } catch (err) {
    flashTerminal.writeLine(`[ERROR] ${err?.message || err}`);
    els.downloadGuideDetails.open = true;
    showFlashResult(
      "error",
      "Could Not Enter ESP32-S3 Bootloader",
      `${err?.message || err}. Hold G0 (BOOT) while plugging in or resetting the Cardputer, then try again.`,
    );
    await disconnectFlasher();
  } finally {
    state.isBusy = false;
    updateActionStates();
  }
}

async function resolveFlashItems() {
  if (state.sourceMode === "published") {
    const parts = getSelectedPublishedParts();
    if (parts.length === 0) {
      throw new Error("No published firmware parts selected.");
    }
    const items = [];
    for (const part of parts) {
      const resolved = await fetchPublishedPart(part);
      const inspection = inspectBinary(resolved.data, resolved.fileName);
      items.push({ ...resolved, inspection });
    }
    return items;
  }

  const items = [];
  const usedOffsets = new Set();
  for (const item of state.queue) {
    if (!(item.data instanceof Uint8Array) || item.data.byteLength === 0) {
      continue;
    }
    if (!Number.isInteger(item.address) || item.address < 0) {
      throw new Error(`Invalid flash offset for ${item.fileName}`);
    }
    if (usedOffsets.has(item.address)) {
      throw new Error(`Duplicate flash offset ${formatHex(item.address)}`);
    }
    usedOffsets.add(item.address);
    items.push(item);
  }
  if (items.length === 0) {
    throw new Error("Select a .bin or .hex firmware file first.");
  }
  return items;
}

async function acquireWakeLock() {
  if (!("wakeLock" in navigator) || typeof navigator.wakeLock.request !== "function") {
    return null;
  }
  try {
    const lock = await navigator.wakeLock.request("screen");
    els.wakeLockBadge.hidden = false;
    return lock;
  } catch {
    return null;
  }
}

async function releaseWakeLock(lock) {
  els.wakeLockBadge.hidden = true;
  if (lock) {
    await lock.release().catch(() => undefined);
  }
}

function setProgress(pct, writtenBytes, totalBytes, startedAtMs, statusText) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  els.progressStatusText.textContent = statusText;
  els.flashProgressBar.setAttribute("aria-valuenow", String(clamped));
  els.flashProgressFill.style.width = `${clamped}%`;
  els.progressPercent.textContent = `${clamped}%`;
  els.progressBytes.textContent = `${formatBytes(writtenBytes)} / ${formatBytes(totalBytes)}`;
  const elapsedSec = Math.max(0.1, (performance.now() - startedAtMs) / 1000);
  const kbps = writtenBytes / 1024 / elapsedSec;
  els.progressSpeed.textContent = `${kbps.toFixed(1)} KB/s`;
  els.progressElapsed.textContent = `${elapsedSec.toFixed(1)}s`;
}

async function runFlash() {
  if (!state.flasher.loader || state.isBusy) return;
  hideFlashResult();

  let items;
  try {
    items = await resolveFlashItems();
  } catch (err) {
    showFlashResult("error", "Firmware Error", err.message || String(err));
    return;
  }

  if (!els.allowNonS3Checkbox.checked) {
    if (state.flasher.chipName && state.flasher.chipName !== "ESP32-S3") {
      showFlashResult(
        "error",
        "Chip Mismatch",
        `Connected chip is ${state.flasher.chipName}. Enable "Allow flashing image not targeting ESP32-S3" to override.`,
      );
      return;
    }
    const mismatched = items.find(
      (item) => item.inspection?.header && !item.inspection.isEsp32S3,
    );
    if (mismatched) {
      showFlashResult(
        "error",
        "Image Targets Wrong Chip",
        `${mismatched.fileName} targets ${mismatched.inspection.chipName}, not ESP32-S3.`,
      );
      return;
    }
  }

  const eraseAll = Boolean(els.eraseAllCheckbox.checked);
  if (
    eraseAll &&
    !window.confirm(
      "Erase entire flash before writing? This deletes NVS settings and all files in /storage.",
    )
  ) {
    return;
  }

  state.isBusy = true;
  updateActionStates();
  els.progressArea.hidden = false;
  els.flashLogDetails.open = true;

  const totalUncompressed = items.reduce((sum, item) => sum + item.data.byteLength, 0);
  const startedAt = performance.now();
  setProgress(0, 0, totalUncompressed, startedAt, eraseAll ? "Erasing & flashing…" : "Flashing firmware…");

  const wakeLock = await acquireWakeLock();
  try {
    const fileArray = items.map((item) => ({
      data: item.data,
      address: item.address,
    }));

    const completedPrior = (index) => {
      let sum = 0;
      for (let i = 0; i < index; i++) {
        sum += items[i].data.byteLength;
      }
      return sum;
    };

    await state.flasher.loader.writeFlash({
      fileArray,
      flashMode: "keep",
      flashFreq: "keep",
      flashSize: "keep",
      eraseAll,
      compress: true,
      reportProgress: (fileIndex, written, total) => {
        const currentLen = items[fileIndex]?.data.byteLength ?? 0;
        const frac = total > 0 ? Math.min(1, written / total) : 1;
        const overallWritten = completedPrior(fileIndex) + Math.round(frac * currentLen);
        const pct = totalUncompressed > 0 ? (overallWritten / totalUncompressed) * 100 : 100;
        setProgress(
          pct,
          overallWritten,
          totalUncompressed,
          startedAt,
          `Flashing ${items[fileIndex]?.fileName || "image"} (${fileIndex + 1}/${items.length})…`,
        );
      },
    });

    setProgress(100, totalUncompressed, totalUncompressed, startedAt, "Resetting Cardputer…");
    await state.flasher.loader.after("hard_reset").catch(() => undefined);

    flashTerminal.writeLine("[DONE] Firmware flashed and verified. Device reset.");
    showFlashResult(
      "ok",
      "Flash Complete",
      `Wrote ${formatBytes(totalUncompressed)} and reset Cardputer. If it stayed in bootloader after a manual G0 boot, tap RST or power-cycle it.`,
      true,
    );
    await disconnectFlasher();
  } catch (err) {
    flashTerminal.writeLine(`[ERROR] ${err?.message || err}`);
    showFlashResult("error", "Flashing Failed", err?.message || String(err));
  } finally {
    await releaseWakeLock(wakeLock);
    state.isBusy = false;
    updateActionStates();
  }
}

async function runEraseFlash() {
  if (!state.flasher.loader || state.isBusy) return;
  if (
    !window.confirm(
      "Erase the entire 8 MB flash chip? This deletes firmware, NVS calibration, and /storage files.",
    )
  ) {
    return;
  }

  hideFlashResult();
  state.isBusy = true;
  updateActionStates();
  els.flashLogDetails.open = true;
  const wakeLock = await acquireWakeLock();
  try {
    flashTerminal.writeLine("[ERASE] Erasing entire flash…");
    await state.flasher.loader.eraseFlash();
    flashTerminal.writeLine("[ERASE] Complete.");
    showFlashResult("ok", "Flash Erased", "All 8 MB of SPI flash erased.");
  } catch (err) {
    flashTerminal.writeLine(`[ERROR] ${err?.message || err}`);
    showFlashResult("error", "Erase Failed", err?.message || String(err));
  } finally {
    await releaseWakeLock(wakeLock);
    state.isBusy = false;
    updateActionStates();
  }
}

function appendConsoleLine(line) {
  const span = document.createElement("div");
  const match = IDF_LOG_LEVEL_RE.exec(line);
  if (match) {
    span.className =
      match[1] === "E"
        ? "log-line-error"
        : match[1] === "W"
          ? "log-line-warn"
          : "log-line-info";
  }
  span.textContent = line;
  els.consoleOutput.appendChild(span);

  while (els.consoleOutput.childElementCount > MAX_CONSOLE_LINES) {
    els.consoleOutput.firstElementChild?.remove();
  }

  state.console.textLog += `${line}\n`;
  if (els.consoleAutoScrollCheckbox.checked) {
    els.consoleOutput.scrollTop = els.consoleOutput.scrollHeight;
  }
}

async function connectConsole() {
  if (!state.console.closed) return;

  if (state.flasher.loader || state.flasher.transport) {
    await disconnectFlasher();
  }

  let picked;
  try {
    picked = await requestPort(els.transportModeSelect.value);
  } catch (err) {
    if (err?.name !== "NotFoundError") {
      appendConsoleLine(`[USB ERROR] ${err.message || String(err)}`);
    }
    return;
  }

  const baud = Number.parseInt(els.consoleBaudSelect.value, 10) || 115200;
  const transport = new Transport(picked.port, false);

  state.console.port = picked.port;
  state.console.transport = transport;
  state.console.closed = false;
  state.console.lineBuffer = "";

  els.consoleConnectButton.hidden = true;
  els.consoleDisconnectButton.hidden = false;
  els.consoleResetButton.disabled = false;

  transport.setDeviceLostCallback(() => {
    if (!state.console.closed) {
      appendConsoleLine("[Serial connection lost]");
      disconnectConsole();
    }
  });

  try {
    await transport.connect(baud);
    appendConsoleLine(`[Connected to ${picked.deviceLabel} @ ${baud} baud]`);

    const decoder = new TextDecoder("utf-8", { fatal: false });
    await transport.rawRead(
      (chunk) => {
        state.console.lineBuffer += decoder.decode(chunk, { stream: true });
        let idx;
        while ((idx = state.console.lineBuffer.indexOf("\n")) !== -1) {
          const rawLine = state.console.lineBuffer.slice(0, idx).replace(/\r$/, "");
          state.console.lineBuffer = state.console.lineBuffer.slice(idx + 1);
          appendConsoleLine(rawLine);
        }
      },
      () => state.console.closed,
    );
  } catch (err) {
    if (!state.console.closed) {
      appendConsoleLine(`[Console error] ${err?.message || err}`);
    }
  } finally {
    if (!state.console.closed) {
      await disconnectConsole();
    }
  }
}

async function disconnectConsole() {
  state.console.closed = true;
  const { transport, port, lineBuffer } = state.console;
  if (lineBuffer.length > 0) {
    appendConsoleLine(lineBuffer);
  }
  state.console.lineBuffer = "";
  state.console.transport = null;
  state.console.port = null;

  els.consoleConnectButton.hidden = false;
  els.consoleDisconnectButton.hidden = true;
  els.consoleResetButton.disabled = true;

  if (transport) {
    await transport.disconnect().catch(() => undefined);
  } else if (port) {
    await port.close?.().catch(() => undefined);
  }
}

async function pulseConsoleReset() {
  const { transport } = state.console;
  if (!transport) return;
  try {
    await transport.setDTR(false);
    await transport.setRTS(true);
    await sleep(100);
    await transport.setRTS(false);
    appendConsoleLine("[Hardware reset pulsed]");
  } catch (err) {
    appendConsoleLine(`[Reset failed] ${err?.message || err}`);
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    els.swStatusText.textContent = "";
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register("./sw.js");
    els.swStatusText.textContent = reg.active ? "Offline Ready" : "SW Registered";
  } catch {
    els.swStatusText.textContent = "";
  }
}

function wireEvents() {
  els.tabFlashButton.addEventListener("click", () => switchTab("flash"));
  els.tabConsoleButton.addEventListener("click", () => switchTab("console"));

  els.sourceLocalButton.addEventListener("click", () => setSourceMode("local"));
  els.sourcePublishedButton.addEventListener("click", () => setSourceMode("published"));
  els.switchToLocalButton.addEventListener("click", () => setSourceMode("local"));

  els.localFileInput.addEventListener("change", () => {
    const file = els.localFileInput.files?.[0];
    if (file) handleLocalFile(file);
  });

  els.fileDropZone.addEventListener("dragover", (evt) => {
    evt.preventDefault();
    els.fileDropZone.classList.add("is-dragover");
  });
  els.fileDropZone.addEventListener("dragleave", () => {
    els.fileDropZone.classList.remove("is-dragover");
  });
  els.fileDropZone.addEventListener("drop", (evt) => {
    evt.preventDefault();
    els.fileDropZone.classList.remove("is-dragover");
    const file = evt.dataTransfer?.files?.[0];
    if (file) handleLocalFile(file);
  });

  els.addBinRowButton.addEventListener("click", () => {
    state.queue.push({
      id: state.nextRowId++,
      address: state.queue.length === 0 ? 0x0 : CPA_APP_OFFSET,
      fileName: "",
      data: null,
      inspection: null,
      manualOffset: false,
    });
    renderCustomQueue();
    updateActionStates();
  });

  els.clearQueueButton.addEventListener("click", () => {
    state.queue = [];
    els.localFileInput.value = "";
    renderCustomQueue();
    renderInspector(null);
    updateActionStates();
  });

  els.publishedBuildSelect.addEventListener("change", renderPublishedSelection);
  els.presetAppOnlyButton.addEventListener("click", () => {
    state.publishedPreset = "app";
    renderPublishedSelection();
  });
  els.presetMergedButton.addEventListener("click", () => {
    state.publishedPreset = "merged";
    renderPublishedSelection();
  });
  els.cacheOfflineButton.addEventListener("click", cachePublishedOffline);

  els.transportModeSelect.addEventListener("change", updateEnvironmentUI);
  els.connectDeviceButton.addEventListener("click", connectFlasher);
  els.disconnectDeviceButton.addEventListener("click", disconnectFlasher);
  els.flashButton.addEventListener("click", runFlash);
  els.eraseChipButton.addEventListener("click", runEraseFlash);
  els.openConsoleAfterFlashButton.addEventListener("click", () => switchTab("console"));

  els.copyFlashLogButton.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(els.flashLogOutput.textContent || "").catch(() => undefined);
  });
  els.clearFlashLogButton.addEventListener("click", () => {
    els.flashLogOutput.textContent = "";
  });

  els.consoleConnectButton.addEventListener("click", connectConsole);
  els.consoleDisconnectButton.addEventListener("click", disconnectConsole);
  els.consoleResetButton.addEventListener("click", pulseConsoleReset);
  els.consoleCopyButton.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(state.console.textLog).catch(() => undefined);
  });
  els.consoleClearButton.addEventListener("click", () => {
    state.console.textLog = "";
    els.consoleOutput.innerHTML = "";
  });

  window.addEventListener("beforeinstallprompt", (evt) => {
    evt.preventDefault();
    state.deferredInstallPrompt = evt;
    els.installPwaButton.hidden = false;
  });

  els.installPwaButton.addEventListener("click", async () => {
    const promptEvt = state.deferredInstallPrompt;
    if (!promptEvt) return;
    await promptEvt.prompt();
    state.deferredInstallPrompt = null;
    els.installPwaButton.hidden = true;
  });
}

function init() {
  updateEnvironmentUI();
  wireEvents();
  updateActionStates();
  loadManifest();
  registerServiceWorker();
}

init();
