(() => {
  "use strict";

  const ACCEPTED_EXTENSIONS = new Set(["aep", "aepx", "ffx"]);
  const AE_2020_MAJOR = 17;
  const MAX_FILE_SIZE = 750 * 1024 * 1024;
  const FULL_HASH_LIMIT = 64 * 1024 * 1024;
  const SAMPLE_SIZE = 6 * 1024 * 1024;
  const KNOWN_AE_MAJORS = [26, 25, 24, 23, 22, 18, 17];

  const element = (id) => document.getElementById(id);
  const fileInput = element("file-input");
  const dropZone = element("drop-zone");
  let inspection = null;

  function setVisible(id, visible) {
    element(id).hidden = !visible;
  }

  function formatBytes(bytes) {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
  }

  function extractVersion(text) {
    const patterns = [
      /After\s*Effects(?:\s*(?:version|v))?[^\d]{0,24}(\d{1,2}(?:\.\d+){0,2})/i,
      /(?:creator|app|application|project)[_-]?version[\s=:"']{1,12}(\d{1,2}(?:\.\d+){0,2})/i,
      /version[\s=:"']{1,12}(2[2-6]|1[7-8])(?:\.(\d+))?/i,
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) return match[1] + (match[2] ? `.${match[2]}` : "");
    }
    return null;
  }

  function createBacksaveChain(sourceMajor) {
    if (sourceMajor === null || sourceMajor <= AE_2020_MAJOR) return [];
    const knownIndex = KNOWN_AE_MAJORS.indexOf(sourceMajor);
    if (knownIndex >= 0) return KNOWN_AE_MAJORS.slice(knownIndex);

    const chain = [sourceMajor];
    while (chain[chain.length - 1] > AE_2020_MAJOR && chain.length < 14) {
      chain.push(chain[chain.length - 1] - 1);
    }
    return chain;
  }

  function fallbackFingerprint(bytes) {
    let hash = 2166136261;
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0").repeat(4);
  }

  async function createFingerprint(file) {
    let bytes;
    let scope = "complete file";

    if (file.size <= FULL_HASH_LIMIT) {
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      scope = "first and last 6 MB";
      const first = new Uint8Array(await file.slice(0, SAMPLE_SIZE).arrayBuffer());
      const last = new Uint8Array(await file.slice(Math.max(0, file.size - SAMPLE_SIZE)).arrayBuffer());
      const sizeBytes = new TextEncoder().encode(String(file.size));
      bytes = new Uint8Array(first.length + last.length + sizeBytes.length);
      bytes.set(first, 0);
      bytes.set(last, first.length);
      bytes.set(sizeBytes, first.length + last.length);
    }

    try {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return {
        value: Array.from(new Uint8Array(digest), (item) => item.toString(16).padStart(2, "0")).join(""),
        scope,
      };
    } catch {
      return { value: fallbackFingerprint(bytes), scope };
    }
  }

  async function inspectFile(file) {
    const extension = (file.name.split(".").pop() || "").toLowerCase();
    if (!ACCEPTED_EXTENSIONS.has(extension)) throw new Error("Choose an AEP, AEPX, or FFX file.");
    if (file.size === 0) throw new Error("This file is empty.");
    if (file.size > MAX_FILE_SIZE) throw new Error("This browser tool supports files up to 750 MB.");

    const kind = extension.toUpperCase();
    const sampleBuffer = await file.slice(0, Math.min(file.size, SAMPLE_SIZE)).arrayBuffer();
    const bytes = new Uint8Array(sampleBuffer);
    const header = new TextDecoder("latin1").decode(bytes.slice(0, 64));
    const searchableText = new TextDecoder("latin1").decode(bytes).replace(/[\u0000-\u001f]/g, " ");
    let signature = "plausible";

    if (kind === "AEPX") {
      const xmlStart = new TextDecoder("utf-8").decode(bytes.slice(0, 256)).trimStart();
      if (!xmlStart.startsWith("<")) throw new Error("This AEPX file does not begin with XML markup.");

      if (file.size <= FULL_HASH_LIMIT) {
        const parsed = new DOMParser().parseFromString(await file.text(), "application/xml");
        if (parsed.querySelector("parsererror")) throw new Error("This AEPX is not valid XML and may already be damaged.");
        signature = "verified";
      }
    } else if (header.startsWith("RIFX") || header.includes("Egg!")) {
      signature = "verified";
    } else if (bytes.length < 16) {
      signature = "unrecognized";
    }

    const sourceVersion = extractVersion(searchableText);
    const sourceMajor = sourceVersion ? Number.parseInt(sourceVersion, 10) : null;
    const fingerprint = await createFingerprint(file);
    let state = "unknown";
    let message = "The creating After Effects version could not be detected automatically.";

    if (kind === "FFX") {
      state = "preset";
      message = "Preset compatibility depends on its effects, properties, and plug-ins.";
    } else if (sourceMajor !== null && sourceMajor <= AE_2020_MAJOR) {
      state = "compatible";
      message = "This project already appears compatible with AE 2020 or earlier.";
    } else if (sourceMajor !== null) {
      state = "backsave";
      message = `Detected After Effects ${sourceVersion}. It needs Adobe’s previous-major back-save path.`;
    }

    return {
      file,
      kind,
      signature,
      sourceVersion,
      sourceMajor,
      fingerprint,
      state,
      message,
      chain: createBacksaveChain(sourceMajor),
    };
  }

  function resetInterface() {
    inspection = null;
    fileInput.value = "";
    setVisible("drop-zone", true);
    setVisible("analysis-state", false);
    setVisible("file-summary", false);
    setVisible("report", false);
    element("file-error").hidden = true;
    ["step-one", "step-two", "step-three"].forEach((id) => element(id).classList.remove("active"));
  }

  async function processFile(file) {
    if (!file) return;
    setVisible("drop-zone", false);
    setVisible("analysis-state", true);
    setVisible("file-summary", false);
    setVisible("report", false);
    element("step-one").classList.add("active");

    try {
      inspection = await inspectFile(file);
      renderSummary();
    } catch (error) {
      resetInterface();
      const message = error instanceof Error ? error.message : "The file could not be read.";
      element("file-error").textContent = message;
      element("file-error").hidden = false;
    } finally {
      setVisible("analysis-state", false);
    }
  }

  function renderSummary() {
    const compatible = inspection.state === "compatible";
    setVisible("file-summary", true);
    element("format-badge").textContent = inspection.kind;
    element("file-name").textContent = inspection.file.name;
    element("file-meta").textContent = `${formatBytes(inspection.file.size)} · Structure ${inspection.signature}`;
    element("result-banner").className = `result-banner ${compatible ? "success" : "attention"}`;
    element("result-icon").textContent = compatible ? "✓" : "!";
    element("result-title").textContent = compatible ? "Already AE 2020 compatible" : "Safe path identified";
    element("result-message").textContent = inspection.message;
    element("continue-button").textContent = compatible ? "Validate and download copy" : "View safe conversion path";
  }

  function renderSteps(items) {
    element("safe-steps").innerHTML = items
      .map((text, index) => `<li><i>${index + 1}</i><p>${text}</p></li>`)
      .join("");
  }

  function renderReport() {
    if (!inspection) return;
    const compatible = inspection.state === "compatible";
    const preset = inspection.state === "preset";
    setVisible("report", true);
    element("step-two").classList.add("active");
    element("step-three").classList.toggle("active", compatible);
    element("source-value").textContent = inspection.sourceVersion ? `AE ${inspection.sourceVersion}` : "Not detected";
    element("format-value").textContent = inspection.kind;
    element("fingerprint-value").textContent = `${inspection.fingerprint.value.slice(0, 12)}…`;
    element("outcome-card").classList.toggle("success", compatible);
    element("outcome-icon").textContent = compatible ? "✓" : "!";
    element("version-chain").innerHTML = "";

    if (compatible) {
      element("outcome-kicker").textContent = "Verified copy available";
      element("outcome-title").textContent = "The project already targets AE 2020 or earlier.";
      element("outcome-message").textContent = "The download is byte-identical to your selected file and receives a new name, so the original cannot be overwritten.";
      element("report-button").textContent = "Download compatibility report";
      element("backup-button").textContent = "Download verified copy";
      renderSteps(["Keep the original archived.", "Open the newly named copy in AE 2020.", "Check footage, fonts, expressions, effects, and a final render."]);
    } else if (preset) {
      element("outcome-kicker").textContent = "Preset verification required";
      element("outcome-title").textContent = "FFX presets cannot be safely rewritten in a browser.";
      element("outcome-message").textContent = "Apply it to a duplicate AE 2020 project. Rebuild any effect or property that AE 2020 rejects, then save a new preset from AE 2020.";
      element("report-button").textContent = "Download test checklist";
      element("backup-button").textContent = "Download untouched backup";
      renderSteps(["Create a duplicate AE 2020 test project.", "Apply the preset to a matching layer.", "Rebuild and resave any rejected property."]);
    } else {
      element("outcome-kicker").textContent = "After Effects step required";
      element("outcome-title").textContent = "A browser-only binary rewrite would risk corrupting this project.";
      element("outcome-message").textContent = "Use After Effects to save a copy for the previous major version, repeating the process until the project reaches AE 2020.";
      element("report-button").textContent = "Download migration plan";
      element("backup-button").textContent = "Download untouched backup";
      element("version-chain").innerHTML = inspection.chain.length
        ? inspection.chain.map((major) => `<span>${major}.x</span>`).join("")
        : "<span>Open in its creating version first</span>";
      renderSteps(["Duplicate the original before opening it.", "Use File → Save As → Save a Copy As previous major version.", "Repeat until 17.x, then check every composition in AE 2020."]);
    }

    element("report").scrollIntoView({ behavior: "smooth" });
  }

  function safeBaseName(filename) {
    const lastDot = filename.lastIndexOf(".");
    return lastDot > 0 ? filename.slice(0, lastDot) : filename;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function buildReport() {
    const versionPath = inspection.chain.length
      ? inspection.chain.map((major) => `${major}.x`).join(" → ")
      : "Not determined or not required";

    return [
      "AE BACKSAVE — AE 2020 MIGRATION REPORT",
      "========================================",
      "",
      `File: ${inspection.file.name}`,
      `Format: ${inspection.kind}`,
      `Size: ${formatBytes(inspection.file.size)}`,
      `Source version: ${inspection.sourceVersion || "Not detected"}`,
      "Target: After Effects 2020 (17.x)",
      `Container check: ${inspection.signature}`,
      `Local fingerprint (${inspection.fingerprint.scope}): ${inspection.fingerprint.value}`,
      `Required version path: ${versionPath}`,
      "",
      "SAFE WORKFLOW",
      "1. Keep the original untouched and work on a duplicate.",
      "2. For a newer AEP/AEPX, use File > Save As > Save a Copy As <previous major version>.",
      "3. Repeat in each required major version until 17.x.",
      "4. In AE 2020, check plug-ins, fonts, footage, expressions, effects, colors, and renders.",
      "",
      "Important: FFX presets and features introduced after AE 2020 may require rebuilding.",
      "The selected original was not modified or uploaded.",
    ].join("\n");
  }

  element("choose-button").addEventListener("click", () => fileInput.click());
  element("change-button").addEventListener("click", resetInterface);
  element("continue-button").addEventListener("click", renderReport);
  fileInput.addEventListener("change", (event) => processFile(event.target.files[0]));
  element("report-button").addEventListener("click", () => {
    if (!inspection) return;
    downloadBlob(new Blob([buildReport()], { type: "text/plain;charset=utf-8" }), `${safeBaseName(inspection.file.name)}-AE2020-migration-report.txt`);
  });
  element("backup-button").addEventListener("click", () => {
    if (!inspection) return;
    const extension = inspection.file.name.split(".").pop() || "aep";
    const suffix = inspection.state === "compatible" ? "AE2020-verified" : "untouched-backup";
    downloadBlob(inspection.file, `${safeBaseName(inspection.file.name)}-${suffix}.${extension}`);
  });

  ["dragenter", "dragover"].forEach((eventName) => {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add("dragging");
      element("drop-title").textContent = "Release to analyze";
    });
  });
  ["dragleave", "drop"].forEach((eventName) => {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove("dragging");
      element("drop-title").textContent = "Drop a project here";
    });
  });
  dropZone.addEventListener("drop", (event) => processFile(event.dataTransfer.files[0]));
})();
