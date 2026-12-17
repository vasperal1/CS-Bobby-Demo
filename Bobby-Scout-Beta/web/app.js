/* Local UI: bundled examples and parsed loopback evidence are separate inputs. */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const sampleButton = $("sample-button");
  const fileInput = $("demo-files");
  const folderInput = $("demo-folder");
  const folderList = $("folder-file-list");
  const folderSearch = $("folder-search");
  const scoutButton = $("scout-button");
  const scoutMode = $("scout-mode");
  const resultPanel = $("result-panel");
  const librarySelection = $("library-selection");
  const fileList = $("file-list");
  const roundList = $("round-list");
  const status = $("status");
  const viewer = $("viewer");
  const replayBack = $("replay-back-evidence");
  const replayStacked = window.matchMedia("(max-width: 790px)");
  const maxRecordings = window.BobbyLibrary?.MAX_RECORDINGS || 5;
  const folderPageSize = 24;

  let mode = "empty";
  let inputGeneration = 0;
  let report = null;
  let currentRound = null;
  let liveApi = null;
  let selectedFiles = [];
  let inventoryReady = false;
  let allBytesChecked = false;
  let importRequest = null;
  let replayMomentId = null;
  let evidenceAnchor = null;
  let openingComparison = null;
  let openingHit = null;
  let flashWindowVersion = null;
  let loadoutSetupScope = null;
  let loadoutPrepBrief = null;
  let focusSide = null;
  let focusPlayerId = null;
  let folderEntries = [];
  let folderChecked = new Set();
  let folderVisibleLimit = folderPageSize;
  let folderScan = null;
  let parserState = "offline";
  let radarPhase = "pending";
  let rememberedAdvertised = false;
  let rememberedAuthorized = false;
  let rememberedData = null;
  let rememberedControl = null;
  let rememberedNeedsRefresh = false;
  let rememberedNotice = "";
  let prepBriefText = "";
  let prepBriefVersion = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function say(message) {
    status.textContent = message;
  }

  function showError(message = "") {
    $("library-alert").textContent = message;
    $("library-alert").hidden = !message;
  }

  function cancelImport() {
    importRequest?.abort();
    importRequest = null;
    scoutButton.removeAttribute("aria-busy");
    scoutMode.disabled = false;
  }

  function setLibraryDisclosure(expanded = false) {
    const button = $("library-edit");
    const summary = $("library-summary");
    const sources = report?.real ? report.batch?.sources : null;
    const compact = Array.isArray(sources) && report.batch.captures.length > 0;
    const closed = compact && !expanded;
    button.hidden = summary.hidden = !compact;
    $("library-source-actions").hidden = $("library-settings").hidden = closed;
    button.setAttribute("aria-expanded", String(!closed));
    button.textContent = closed ? "Change selection" : "Hide selection";
    if (!compact) {
      summary.textContent = "";
      return;
    }
    const count = report.batch.captures.length;
    const failed = sources.filter(source => source.state === "error").length;
    summary.textContent = [count + " recording" + (count === 1 ? "" : "s") + " loaded",
      report.mode === "regulation" ? "Regulation" : "Pistols",
      failed ? failed + " failed to parse" : "",
      sources.some(source => source.overlap) ? "Possible overlap; review selection" : ""].filter(Boolean).join(" · ");
  }

  function closeReport() {
    resetOpeningConversion();
    clearEvidenceAnchor();
    resetTradeStory();
    resetOpeningComparison();
    resetLoadoutSetups();
    setRegulationScopeControls(false);
    report = null;
    currentRound = null;
    setLibraryDisclosure();
    resetPrepBrief();
    resultPanel.hidden = true;
    document.body.classList.remove("has-scout");
    $("welcome-panel").hidden = false;
    $("route-controls").hidden = true;
    $("route-segments").hidden = true;
    $("batch-team-controls").hidden = true;
    $("regulation-browser").hidden = true;
    $("regulation-first-kill-proof").hidden = true;
    $("contact-panel").hidden = true;
    $("round-story").hidden = true;
    $("setup-snapshot-details").hidden = true;
    $("setup-snapshot-details").open = false;
    $("round-evidence").open = false;
    $("route-details").hidden = true;
    $("route-details").open = false;
    replayMomentId = null;
    focusSide = null;
    focusPlayerId = null;
    viewer.replaceChildren();
  }

  function setSelection(detail) {
    librarySelection.hidden = false;
    $("selection-meta").textContent = detail;
  }

  function usingRecordings() {
    return mode === "files" || mode === "folder" || mode === "remembered";
  }

  function clearFolder() {
    folderScan?.abort();
    folderScan = null;
    folderInput.value = "";
    folderEntries = [];
    folderChecked = new Set();
    folderVisibleLimit = folderPageSize;
    folderSearch.value = "";
    folderList.replaceChildren();
    $("folder-inventory").hidden = true;
    $("folder-tools").hidden = true;
    $("folder-empty-filter").hidden = true;
    $("folder-more").hidden = true;
    $("folder-session-note").hidden = false;
    $("folder-remembered-note").hidden = true;
  }

  function initialLibraryCopy() {
    if (liveApi) return "Choose a .dem or .dem.zst file, pick up to " + maxRecordings +
      " recordings from a folder, or try the synthetic sample.";
    if (parserState === "checking") return "Checking for the local parser. You can choose files or a folder now; Scout waits for confirmation.";
    return "Choose local files or a folder to build your selection. In this view, only the synthetic sample runs Scout.";
  }

  function chooseSample() {
    ++inputGeneration;
    cancelImport();
    showError();
    $("batch-results").hidden = true;
    selectedFiles = [];
    inventoryReady = false;
    clearFolder();
    fileInput.value = "";
    fileList.hidden = true;
    fileList.replaceChildren();
    closeReport();
    if (!Array.isArray(window.BOBBY_SAMPLE?.rounds) || !window.BOBBY_SAMPLE.rounds.length) {
      mode = "empty";
      setSelection("Synthetic sample not available.");
      $("library-note").textContent = "Keep sample.js beside index.html to run the sample.";
      scoutButton.disabled = true;
      say("Synthetic sample not available.");
      return;
    }
    mode = "sample";
    syncRememberedPanel();
    const sample = window.BOBBY_SAMPLE;
    setSelection(sample.team + "  ·  " + sample.map + "  ·  " + sample.rounds.length + " synthetic CT pistol rounds");
    $("library-note").textContent = "Ready to scout the bundled sample. These are invented rounds and utility records.";
    scoutButton.disabled = false;
    say("Synthetic sample ready. Choose Confirm and Scout.");
  }

  function fileIssue(file) {
    if (!/\.dem(?:\.zst)?$/i.test(file.name)) return "Local parsing accepts .dem or .dem.zst recordings only.";
    const limit = /\.zst$/i.test(file.name) ? liveApi.maxCompressedBytes : liveApi.maxDemoBytes;
    if (file.size === 0) return "This file contains no demo data.";
    if (file.size > limit) return "This recording exceeds the local parser’s " + (limit / 1048576) + " MiB input limit.";
    return "";
  }

  function batchIssue() {
    if (!selectedFiles.length || selectedFiles.length > maxRecordings) {
      return "Select between 1 and " + maxRecordings + " recordings for the local parser.";
    }
    if (selectedFiles.every(file => fileIssue(file))) {
      return selectedFiles.length === 1 ? fileIssue(selectedFiles[0]) : "None of the selected files can be parsed locally.";
    }
    return "";
  }

  function updateInventoryNote() {
    if (!usingRecordings() || !inventoryReady || importRequest || report) return;
    if (rememberedControl) {
      scoutButton.disabled = true;
      $("library-note").textContent = "Finish the remembered-folder request before scouting.";
      return;
    }
    if (mode === "remembered" && (!rememberedAuthorized || rememberedNeedsRefresh)) {
      scoutButton.disabled = true;
      $("library-note").textContent = rememberedAuthorized
        ? "Refresh the remembered folder before scouting again."
        : "Reopen Bobby from the Windows launcher to use the remembered folder, or choose files directly.";
      return;
    }
    if ((mode === "folder" || mode === "remembered") && !selectedFiles.length) {
      $("library-note").textContent = folderEntries.length
        ? "Choose up to " + maxRecordings + " recordings from this folder."
        : "No selectable recordings in this inventory. Choose another folder, individual files, or the synthetic sample.";
      if (!liveApi && folderEntries.length) {
        $("library-note").textContent += " Real files can’t run Scout without the local parser.";
      }
      scoutButton.disabled = true;
      return;
    }
    const check = allBytesChecked ? "Exact byte copies are grouped. " : "Some files could not be byte-checked. ";
    const inventoryNotice = mode !== "files" ? "Folder entries have not been read or byte-checked. " : check;
    if (!liveApi) {
      $("library-note").textContent = inventoryNotice +
        "Different captures of the same match are not merged here. Real files can’t run Scout in this preview.";
      scoutButton.disabled = true;
      return;
    }
    const issue = batchIssue();
    scoutButton.disabled = Boolean(issue);
    if (mode === "remembered") {
      $("library-note").textContent = issue || "Confirm to parse " + selectedFiles.length +
        " selected recording" + (selectedFiles.length === 1 ? "" : "s") + " from the remembered folder, one at a time. No files are uploaded.";
      return;
    }
    $("library-note").textContent = issue || (selectedFiles.length === 1
      ? "Ready to inspect pistol rounds from this recording. Bobby identifies the map after parsing."
      : "Ready to parse " + selectedFiles.length + " selections one at a time. Choose the same recorded team after import.") +
      " Files go only to Bobby’s local parser when you confirm.";
  }

  function setParserEdition() {
    const note = $("parser-edition");
    const result = window.BobbyRadarDiagnostics?.session(liveApi,location);
    if (!result) return;
    note.dataset.packageState = result.code;
    note.textContent = result.text;
  }

  function setRadarDiagnostic(round, phase) {
    const node = $("radar-diagnostic");
    const mode = window.BobbyLibrary?.projectionFor(round);
    const result = window.BobbyRadarDiagnostics?.replay({
      api: liveApi, round, canAlign: !!window.BobbySetposRadar?.profile(round,mode), phase,
      positionPhase: viewer.firstChild?.getAttribute?.("data-bobby-space"),
      artMode: viewer.firstChild?.getAttribute?.("data-bobby-art"),
      reviewedBuilds: window.BobbySetposRadar?.backdropProfile?.(round)?.patches,
    });
    node.hidden = !result;
    node.textContent = result?.text || "";
    if (result) {
      node.dataset.artState = result.artCode;
      node.dataset.dotState = result.dotCode;
    } else {
      delete node.dataset.artState;
      delete node.dataset.dotState;
    }
  }

  async function detectLocalParser() {
    setParserEdition();
    if (!/^https?:$/.test(location.protocol) ||
        !["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) return;
    parserState = "checking";
    $("parser-status").textContent = "Checking local parser…";
    $("parser-detail").textContent = "Checking whether this browser session is connected to Bobby’s local parser.";
    if (mode === "empty") $("library-note").textContent = initialLibraryCopy();
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 5000);
    try {
      const res = await fetch("/api/health", {cache: "no-store", redirect: "error", credentials: "omit", signal: timeout.signal});
      if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw new Error("Local parser unavailable");
      const info = await res.json();
      if (info?.ok !== true || info.api !== "bobby-scout" ||
          !Number.isInteger(info.maxDemoBytes) || !Number.isInteger(info.maxCompressedBytes) ||
          info.maxDemoBytes <= 0 || info.maxCompressedBytes <= 0) throw new Error("Local parser unavailable");
      liveApi = info;
      const canRegulation = Array.isArray(info.scoutModes) && info.scoutModes.includes("regulation");
      $("scout-mode-control").hidden = !canRegulation;
      if (!canRegulation) scoutMode.value = "pistols";
      parserState = "ready";
      $("parser-status").className = "workbench-status is-ready";
      $("parser-status").textContent = "Local parser ready";
      const supported = Array.isArray(info.supportedMaps) ? info.supportedMaps : ["de_dust2"];
      const labels = [...new Set(supported.map(value => window.BobbyLibrary.mapMeta(
        typeof value === "string" ? value : value?.key || value?.label
      )?.label).filter(Boolean))];
      const scopeLabel = canRegulation ? "verified regulation" : "pistols";
      $("supported-maps-heading").textContent = labels.length ? labels.join(" / ") + " · " + scopeLabel
        : canRegulation ? "Verified regulation rounds" : "Pistol rounds";
      const candidateMaps = supported.map(value => window.BobbyLibrary.mapMeta(
        typeof value === "string" ? value : value?.key || value?.label
      )).filter(map => map?.candidatePatch);
      const projectionNote = $("projection-capability");
      projectionNote.hidden = !candidateMaps.length;
      projectionNote.textContent = candidateMaps.map(map => map.label + " (patch " + map.candidatePatch + ")").join(", ") +
        " use candidate coordinate grids on the listed patches. Other patches keep event evidence, without a grid.";
      $("parser-detail").textContent = "Bobby can parse up to " + maxRecordings +
        " local .dem or .dem.zst recordings in one Scout run. Nothing is parsed before you confirm.";
      if (info.supportsSecondPistol === false) {
        $("pistol-scope").textContent = "This parser supports R1 only. It can show historical CT setup counts, timestamped utility, and sampled player routes.";
      }
      if (canRegulation) {
        $("pistol-scope").textContent = "Pistols by default. All verified regulation adds later rounds and freeze-end gear snapshots. Overtime is not included.";
      }
      $("overlay-capability").hidden = info.calloutOverlayConfigured !== true;
      $("welcome-note").textContent = "Confirm a file or folder selection to see the Scout results and replay here. The synthetic sample stays separate.";
      connectRemembered(info);
      if (canRegulation) {
        $("unavailable-capabilities").textContent = "Out of scope: overtime replay, unsupported maps, inferred buy intent, and automatic match reconciliation.";
      }

    } catch {
      parserState = "unavailable";
      $("parser-status").textContent = "Local parser not connected";
      $("parser-detail").textContent = "File and folder inventory still work. Start Bobby’s local parser to scout real demos, or use the synthetic sample.";
    } finally {
      clearTimeout(timer);
      setParserEdition();
      if (mode === "empty") $("library-note").textContent = initialLibraryCopy();
      if (mode === "folder") {
        // A late health response can supply the per-file size limit.
        folderChecked = new Set([...folderChecked].filter(id => folderEntries.some(e =>
          e.id === id && (!liveApi || !fileIssue(e.file)))));
        renderFolderEntries();
        refreshFolderChecks();
      }
      updateInventoryNote();
    }
  }

  function localRows(files) {
    return files.map((file) => ({name: file.name, aliases: [], copies: 1, size: file.size, status: "uninspected"}));
  }

  function displayLeaf(value) {
    return typeof value === "string" && value.trim() && value.length <= 255 &&
      !/[\\/:\x00-\x1f\x7f]/.test(value) ? value : "";
  }

  function rememberedInventory(payload) {
    if (!payload || !["ready", "not-configured", "stale"].includes(payload.status)) {
      throw new Error("The local folder service did not return a usable inventory.");
    }
    const entries = [];
    const seen = new Set();
    if (payload.status === "ready") {
      if (!Array.isArray(payload.entries)) throw new Error("The local folder service did not return a usable inventory.");
      for (const raw of payload.entries.slice(0, 200)) {
        const name = displayLeaf(raw?.name);
        if (!name || !/\.dem(?:\.zst)?$/i.test(name) || !/^[a-f0-9]{32}$/.test(raw.id) ||
            seen.has(raw.id) || !Number.isSafeInteger(raw.size) || raw.size <= 0) continue;
        seen.add(raw.id);
        const file = {id: raw.id, name, size: raw.size,
          lastModified: Number.isSafeInteger(raw.lastModified) ? raw.lastModified : null};
        entries.push({...file, file, relativePath: name});
      }
    }
    return {status: payload.status, folderName: displayLeaf(payload.folderName), entries,
      limited: payload.limited === true || (payload.entries?.length || 0) > 200};
  }

  function rememberedError(message = "") {
    $("remembered-error").textContent = message;
    $("remembered-error").hidden = !message;
  }

  function syncRememberedPanel() {
    const panel = $("remembered-library");
    panel.hidden = !rememberedAdvertised;
    if (!rememberedAdvertised) return;
    const controls = $("remembered-controls");
    controls.hidden = !rememberedAuthorized;
    const text = $("remembered-status");
    if (!rememberedAuthorized) {
      text.textContent = "Reopen Bobby from the Windows launcher to use the remembered folder. You can still choose files or a folder manually.";
      return;
    }
    const ready = rememberedData?.status === "ready";
    const stale = rememberedData?.status === "stale";
    const busy = Boolean(rememberedControl || importRequest);
    const pick = $("remembered-pick");
    pick.textContent = ready || stale ? "Choose a different folder" : "Choose a folder to remember";
    pick.disabled = busy;
    const show = $("remembered-use");
    show.hidden = !ready || mode === "remembered";
    show.disabled = busy || rememberedNeedsRefresh;
    $("remembered-refresh").disabled = busy;
    $("remembered-disconnect").disabled = busy || (!ready && !stale);
    if (rememberedControl) {
      text.textContent = rememberedControl === "pick"
        ? "Finish or cancel the Windows folder chooser."
        : rememberedControl === "disconnect" ? "Forgetting the folder. Demo files are not changed."
        : "Checking remembered folder metadata only…";
    } else if (rememberedNeedsRefresh) {
      text.textContent = "A selected recording changed or is no longer available. Refresh the remembered folder before scouting again.";
    } else if (ready) {
      text.textContent = (rememberedNotice ? rememberedNotice + " " : "") + "Remembered: " +
        (rememberedData.folderName || "Selected folder") + " · " + rememberedData.entries.length + " recordings listed.";
    } else if (stale) {
      text.textContent = "Remembered folder unavailable. It may have moved or be inaccessible. Choose it again or forget it.";
    } else {
      text.textContent = rememberedNotice || "No folder remembered. Choose a local demo folder to remember on this computer.";
    }
  }

  function openRememberedInventory(preserveSelection = false) {
    if (!rememberedAuthorized || rememberedData?.status !== "ready" || rememberedNeedsRefresh) return;
    const prior = preserveSelection && mode === "remembered" ? new Set(folderChecked) : new Set();
    ++inputGeneration;
    cancelImport();
    closeReport();
    showError();
    clearFolder();
    fileInput.value = "";
    fileList.replaceChildren();
    fileList.hidden = true;
    $("batch-results").hidden = true;
    mode = "remembered";
    inventoryReady = true;
    allBytesChecked = false;
    folderEntries = rememberedData.entries;
    folderChecked = new Set(folderEntries.filter(entry => prior.has(entry.id)).map(entry => entry.id));
    setSelection("Remembered folder · " + (rememberedData.folderName || "Selected folder"));
    $("folder-inventory").hidden = false;
    $("folder-tools").hidden = !folderEntries.length;
    $("folder-session-note").hidden = true;
    $("folder-remembered-note").hidden = false;
    $("folder-inventory-status").textContent = folderEntries.length + " demo recording" + (folderEntries.length === 1 ? "" : "s") +
      " listed without reading file contents." + (rememberedData.limited ? " Partial inventory; listing limit reached." : "");
    renderFolderEntries();
    refreshFolderChecks();
    syncRememberedPanel();
  }

  function closeRememberedInventory() {
    if (mode !== "remembered") return;
    ++inputGeneration;
    closeReport();
    clearFolder();
    mode = "empty";
    folderEntries = [];
    selectedFiles = [];
    inventoryReady = false;
    librarySelection.hidden = true;
    $("batch-results").hidden = true;
    scoutButton.disabled = true;
    $("library-note").textContent = initialLibraryCopy();
  }

  async function requestRemembered(action, {startup = false} = {}) {
    if (!rememberedAuthorized || rememberedControl || importRequest) return;
    const generation = inputGeneration;
    rememberedControl = action;
    rememberedNotice = "";
    rememberedError();
    syncRememberedPanel();
    updateInventoryNote();
    try {
      const payload = await window.BobbyLibrary.rememberedRequest(action);
      const next = rememberedInventory(payload);
      rememberedData = next;
      if (payload.cancelled === true) {
        rememberedNotice = "Folder choice cancelled.";
        if (mode === "remembered" && selectedFiles.some(file => !next.entries.some(entry => entry.id === file.id))) {
          rememberedNeedsRefresh = true;
        }
        return;
      }
      rememberedNeedsRefresh = false;
      if (action === "disconnect") {
        rememberedNotice = "Folder forgotten. No demo files were deleted.";
        closeRememberedInventory();
      } else if (next.status !== "ready") {
        closeRememberedInventory();
      } else if (generation === inputGeneration && (action === "pick" || mode === "remembered" || (startup && mode === "empty"))) {
        openRememberedInventory(action === "inventory" && !startup);
      }
    } catch (error) {
      if (error?.status === 403 || error?.status === 404) rememberedAuthorized = false;
      rememberedError(error?.status === 403 || error?.status === 404
        ? "This launcher session is unavailable. Reopen Bobby or choose local files manually."
        : error?.message || "Could not finish the remembered-folder request.");
    } finally {
      rememberedControl = null;
      syncRememberedPanel();
      updateInventoryNote();
    }
  }

  function connectRemembered(info) {
    rememberedAdvertised = info.rememberedLibraryAvailable === true;
    rememberedAuthorized = window.BobbyLibrary.enableRemembered(info);
    syncRememberedPanel();
    if (rememberedAuthorized) {
      $("unavailable-capabilities").textContent = "Out of scope: full-buy and eco rounds, maps outside the supported list, and automatic match reconciliation.";
      requestRemembered("inventory", {startup: true});
    }
  }

  function sizeLabel(bytes) {
    if (!Number.isFinite(bytes)) return "";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1048576).toFixed(1) + " MB";
  }

  async function inventory() {
    const generation = ++inputGeneration;
    const files = Array.from(fileInput.files || []);
    cancelImport();
    showError();
    clearFolder();
    $("batch-results").hidden = true;
    selectedFiles = files;
    inventoryReady = false;
    closeReport();
    scoutButton.disabled = true;
    fileList.replaceChildren();
    fileList.hidden = true;
    if (!files.length) {
      mode = "empty";
      syncRememberedPanel();
      librarySelection.hidden = true;
      $("library-note").textContent = initialLibraryCopy();
      return;
    }
    mode = "files";
    syncRememberedPanel();
    setSelection("Checking " + files.length + " local file" + (files.length === 1 ? "" : "s") + "…");
    $("library-note").textContent = "Inventory only. A local byte check can group identical files. No upload, demo parsing, or match reconciliation.";
    let rows = localRows(files);
    if (window.BobbyLibrary?.inspect && files.length <= maxRecordings) {
      try {
        rows = await window.BobbyLibrary.inspect(files);
      } catch {
        // In environments without a local hashing API, retain file names.
      }
    }
    if (generation !== inputGeneration) return;
    allBytesChecked = rows.every((row) => row.status === "verified");
    setSelection("Individual files · " + files.length + " selected · " + rows.length +
      " inventory entr" + (rows.length === 1 ? "y" : "ies"));
    for (const row of rows) {
      const line = el("li", "file-line");
      const file = el("div", "file-label");
      file.append(el("strong", "", row.name), el("span", "file-size", sizeLabel(row.size)));
      if (row.aliases?.length) file.append(el("span", "file-aliases", "Also selected as: " + row.aliases.join(", ")));
      const detail = row.copies > 1 ? row.copies + " identical copies" :
        row.status === "verified" ? "Byte-checked" : "Not byte-checked";
      const badge = el("span", "pill file-status", detail);
      if (row.reason) badge.title = row.reason;
      line.append(file, badge);
      fileList.append(line);
    }
    fileList.hidden = false;
    inventoryReady = true;
    updateInventoryNote();
    say(files.length + " files added to local inventory." + (liveApi ? "" : " Demo parsing is not available in this preview."));
  }

  function keepInventoryFocusVisible(control) {
    const dock = $("intake-confirmation");
    if (!(control instanceof HTMLElement) || !$("folder-inventory").contains(control) ||
        getComputedStyle(dock).position !== "sticky") return;
    const top = dock.getBoundingClientRect().top;
    if (top > 0 && top < innerHeight && control.getBoundingClientRect().bottom >= top - 8) {
      control.scrollIntoView({block: "center", inline: "nearest"});
    }
  }

  function refreshFolderChecks() {
    selectedFiles = folderEntries.filter(entry => folderChecked.has(entry.id)).map(entry => entry.file);
    const count = selectedFiles.length;
    $("folder-selection-count").textContent = count + " of " + maxRecordings + " selected";
    $("folder-clear").disabled = count === 0;
    for (const checkbox of folderList.querySelectorAll("input[type=checkbox]")) {
      const entry = folderEntries.find(item => String(item.id) === checkbox.value);
      checkbox.checked = !!entry && folderChecked.has(entry.id);
      checkbox.disabled = !entry || (liveApi && !!fileIssue(entry.file)) ||
        (!checkbox.checked && count >= maxRecordings);
    }
    updateInventoryNote();
    keepInventoryFocusVisible(document.activeElement);
  }

  function changeFolderSelection(change) {
    ++inputGeneration;
    cancelImport();
    closeReport();
    showError();
    $("batch-results").hidden = true;
    change();
    refreshFolderChecks();
  }

  function renderFolderEntries() {
    const search = folderSearch.value.trim().toLocaleLowerCase();
    const shown = folderEntries.filter(entry => entry.relativePath.toLocaleLowerCase().includes(search));
    folderList.replaceChildren();
    for (const entry of shown.slice(0, folderVisibleLimit)) {
      const row = el("li", "folder-file");
      const label = el("label", "folder-entry-label");
      const check = el("input", "");
      check.type = "checkbox";
      check.value = String(entry.id);
      check.setAttribute("aria-describedby", "folder-selection-count");
      const detail = el("span", "file-label");
      const title = el("strong", "", entry.relativePath);
      detail.append(title, el("small", "file-size", sizeLabel(entry.size)));
      const issue = liveApi && fileIssue(entry.file);
      if (issue) detail.append(el("small", "folder-note", issue));
      check.addEventListener("change", () => {
        if (check.checked && (folderChecked.size >= maxRecordings || issue) && !folderChecked.has(entry.id)) {
          check.checked = false;
          return;
        }
        changeFolderSelection(() => {
          if (check.checked) folderChecked.add(entry.id);
          else folderChecked.delete(entry.id);
        });
      });
      label.append(check, detail);
      row.append(label);
      folderList.append(row);
    }
    $("folder-empty-filter").hidden = !folderEntries.length || !!shown.length;
    $("folder-more").hidden = shown.length <= folderVisibleLimit;
    $("folder-more").textContent = "Show more recordings (" + Math.max(shown.length - folderVisibleLimit, 0) + ")";
  }

  async function openFolderInventory(source, name) {
    const generation = ++inputGeneration;
    cancelImport();
    closeReport();
    showError();
    clearFolder();
    fileInput.value = "";
    fileList.replaceChildren();
    fileList.hidden = true;
    $("batch-results").hidden = true;
    mode = "folder";
    syncRememberedPanel();
    selectedFiles = [];
    allBytesChecked = false;
    inventoryReady = false;
    scoutButton.disabled = true;
    setSelection("Folder source · " + (name || "Selected folder"));
    $("folder-inventory").hidden = false;
    $("folder-selection-count").textContent = "0 of " + maxRecordings + " selected";
    $("folder-inventory-status").textContent = "Listing demo filenames and sizes…";
    $("library-note").textContent = "Checking folder metadata only. Recording bytes will not be read.";
    const scan = new AbortController();
    folderScan = scan;
    try {
      const result = await window.BobbyLibrary.inventoryFolder(source, {signal: scan.signal});
      if (generation !== inputGeneration || scan.signal.aborted) return;
      folderEntries = result.entries;
      const bits = [folderEntries.length + " demo recording" + (folderEntries.length === 1 ? "" : "s") + " listed."];
      if (result.limited) bits.push("Partial inventory; folder listing limit reached.");
      if (result.unavailable) bits.push("Some folder entries were unavailable.");
      if (result.omitted && !result.limited) bits.push(result.omitted + " other entries not listed.");
      $("folder-inventory-status").textContent = bits.join(" ");
      $("folder-tools").hidden = !folderEntries.length;
    } catch {
      if (generation !== inputGeneration || scan.signal.aborted) return;
      $("folder-inventory-status").textContent = "Folder inventory unavailable.";
      showError("Could not list that folder. Choose the demo files directly or try a different folder.");
    } finally {
      if (folderScan === scan) folderScan = null;
    }
    inventoryReady = true;
    renderFolderEntries();
    refreshFolderChecks();
    say(folderEntries.length + " demo recordings listed. Nothing has been parsed.");
  }

  function chooseNativeFolder() {
    const selected = folderInput.files;
    const files = [];
    // Keep one item beyond the scan cap so the inventory can disclose that
    // more entries exist, without making a full copy of a giant FileList.
    const limit = (window.BobbyLibrary.MAX_FOLDER_SCAN || 2000) + 1;
    for (let i = 0; selected && i < selected.length && i < limit; i++) files.push(selected[i]);
    const root = files[0]?.webkitRelativePath?.split("/")[0];
    openFolderInventory(files, root);
  }

  async function chooseFolderHandle() {
    const generation = inputGeneration;
    try {
      const handle = await window.BobbyLibrary.requestFolder();
      if (handle && generation === inputGeneration) openFolderInventory(handle, handle.name);
    } catch {
      if (generation === inputGeneration) showError("Could not open the folder picker. Choose local files instead.");
    }
  }

  function setupIsKnown(round) {
    if (typeof round?.cohortKnown === "boolean") return round.cohortKnown;
    return round?.known === true && typeof round.setup === "string" && round.setup.trim().length > 0;
  }

  function setSetupUtility(setup) {
    const container = $("setup-utility");
    container.replaceChildren();
    container.hidden = true;
    if (!setup) return;
    const rounds = report.rounds.filter((round) => setupIsKnown(round) && round.setup.trim() === setup);
    const items = new Map();
    const stages = ["bought", "carried", "thrown"];
    for (const round of rounds) {
      for (const utility of round.utility || []) {
        if (!/^B\b/i.test(utility.position || "")) continue;
        const key = JSON.stringify([utility.player, utility.item]);
        if (!items.has(key)) items.set(key, {player: utility.player, item: utility.item, observed: new Map()});
        const observed = items.get(key).observed;
        if (!observed.has(round.id)) observed.set(round.id, []);
        observed.get(round.id).push(utility);
      }
    }
    const awards = [];
    for (const item of items.values()) {
      const counts = {};
      for (const stage of stages) {
        let yes = 0, known = 0;
        for (const entries of item.observed.values()) {
          if (entries.some((entry) => entry[stage] === true)) {
            yes++;
            known++;
          } else if (entries.every((entry) => entry[stage] === false)) {
            known++;
          }
        }
        counts[stage] = {yes, known};
      }
      if (counts.carried.yes) awards.push({item, counts});
    }
    awards.sort((a, b) => b.counts.carried.yes - a.counts.carried.yes ||
      b.counts.thrown.yes - a.counts.thrown.yes ||
      (a.item.player + a.item.item).localeCompare(b.item.player + b.item.item));
    if (!awards.length) return;
    const {item, counts} = awards[0];
    container.hidden = false;
    container.append(el("strong", "", "B utility in this setup: " + item.player + " · " + item.item));
    const stageText = stages.map((stage) => {
      const {yes, known} = counts[stage];
      const unknown = rounds.length - known;
      return stage.charAt(0).toUpperCase() + stage.slice(1) + " " + yes + "/" + rounds.length +
        (unknown ? " (" + unknown + " unknown)" : "");
    });
    container.append(el("span", "", stageText.join(" · ")));
  }

  function setFinding() {
    if (report.mode === "regulation") {
      const finding = $("finding");
      const map = window.BobbyLibrary.mapMeta(report.focusMap);
      const summary = map ? [map.label, report.focusTeam || "", $("regulation-side").value].filter(Boolean).join(" · ")
        : "Choose one map";
      finding.replaceChildren(el("p", "pattern", summary),
        el("p", "pattern-stat", map ? report.rounds.length + " verified source-round entries" : "Rounds stay separate by map."));
      $("evidence-note").textContent = map
        ? "Only verified regulation windows are listed. Loadout filters use observed freeze-end gear, not guessed buy intent."
        : "Choose a map before browsing its rounds.";
      setSetupUtility(null);
      return;
    }
    if (report.real && (report.teamCohort || report.multi)) {
      const finding = $("finding");
      finding.replaceChildren();
      setSetupUtility(null);
      if (!report.teamCohort) {
        finding.append(el("span", "eyebrow", "HISTORICAL CT PISTOLS"),
          el("p", "pattern", !report.focusMap ? "Choose one map" :
            reportTeamNames().length ? "Choose a recorded team" : "Team name unavailable"));
        $("evidence-note").textContent = !report.focusMap
          ? "Setups never pool across maps. Select a map first."
          : reportTeamNames().length ? "Recordings are not pooled across different teams."
          : "The parsed recordings for this map did not contain usable team names.";
        return;
      }
      const c = report.teamCohort;
      finding.append(el("span", "eyebrow", "RECORDED CT PISTOL SNAPSHOTS"),
        el("p", "pattern", report.focusTeam + " · " + window.BobbyLibrary.mapMeta(report.focusMap)?.label));
      const bySource = c.eligible === 0 || c.verifiedEligible !== c.eligible;
      const denominator = bySource ? "source groups" : "verified match maps";
      if (c.rankings.length) {
        const ranks = el("ol", "ranked-setups");
        for (const [label, count] of c.rankings) {
          ranks.append(el("li", "", label + " · " + count + " of " + c.classified + " classified " + denominator));
        }
        finding.append(ranks);
      } else {
        finding.append(el("p", "pattern-stat", c.eligible ? "No classified setups." : "No verified CT pistol for this team."));
      }
      const details = [c.eligible + " eligible " + denominator + " · " + c.classified + " classified · " + c.unknown + " unknown."];
      if (c.noConfirmedCT) details.push(c.noConfirmedCT + " source group(s) had this team but no verified CT pistol; not in the denominator.");
      if (c.excludedOtherTeam) details.push(c.excludedOtherTeam + " source group(s) did not record that exact team name.");
      if (c.conflicts) details.push(c.conflicts + " round(s) had conflicting setup labels across verified matching sources; counted unknown.");
      if (c.ambiguousTeam) details.push(c.ambiguousTeam + " source group(s) had ambiguous historical sides for this team; not counted.");
      if (report.batch.sources.some(source => source.overlap)) {
        if (c.excludedForOverlap) details.push(c.excludedForOverlap + " possible overlap group(s) excluded pending your review.");
        details.push("Potential duplicates are not automatically merged. Count an overlapping group only if you verified it should vote separately.");
      }
      if (bySource) details.push("Counts are by source group, not verified distinct matches.");
      details.push("A setup is a snapshot, not a hold, call, or team-wide tendency.");
      $("evidence-note").textContent = details.join(" ");
      return;
    }
    if (report.real) {
      const round = currentRound || report.rounds[0];
      const showing = focusSide || round.side;
      const team = teamFor(round, showing);
      const finding = $("finding");
      const group = [team, showing].filter(Boolean).join(" · ");
      finding.replaceChildren(el("span", "eyebrow", "ONE RECORDED ROUND"),
        el("p", "pattern", group || "Observed opening"),
        el("p", "pattern-stat", "Round " + round.round + " · " +
          (round.source?.regulationHalf === 2 ? "second-half pistol" : "first-half pistol")));
      const source = round.source || {};
      const focus = teamEvidence(round, showing);
      const parserName = [source.parser, source.parserVersion].filter(Boolean).join(" ");
      $("evidence-note").textContent = [
        focus?.known && focus.setup ? "Snapshot: " + focus.setup + "." : "",
        "Single-round evidence, not a team tendency.", parserName,
        Number.isInteger(source.freezeEndTick) ? "Freeze ends at tick " + source.freezeEndTick + "." : "",
        source.tickClock ? "Clock: " + source.tickClock + "." : "",
      ].filter(Boolean).join(" ");
      setSetupUtility(null);
      return;
    }
    const counts = new Map();
    for (const round of report.rounds) {
      if (!setupIsKnown(round)) continue;
      const label = round.setup.trim();
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const groups = [...counts].sort(([ka, a], [kb, b]) => (b - a) || (ka < kb ? -1 : ka > kb ? 1 : 0));
    const total = report.rounds.length;
    const known = groups.reduce((sum, group) => sum + group[1], 0);
    const unknown = total - known;
    const finding = $("finding");
    finding.replaceChildren();
    let topSetup = null;
    if (groups.length) {
      const count = groups[0][1];
      const leaders = groups.filter((group) => group[1] === count);
      if (leaders.length === 1) topSetup = leaders[0][0];
      finding.append(el("span", "eyebrow", leaders.length > 1 ? "TIED TOP OBSERVATIONS" :
        count > 1 ? "MOST FREQUENT OBSERVED SETUP" : "TOP OBSERVED SETUP"));
      finding.append(el("p", "pattern", leaders.map(([setup]) => setup).join(" · ")));
      finding.append(el("p", "pattern-stat", count + " of " + total + " sampled rounds" +
        (leaders.length > 1 ? " each" : "")));
    } else {
      finding.append(el("span", "eyebrow", "NO CLASSIFIED SETUP"),
        el("p", "pattern", "Not enough evidence"));
    }
    $("evidence-note").textContent = known + " classified · " + unknown +
      " unknown. Counts describe sample snapshots, not a called strategy or a forecast.";
    setSetupUtility(topSetup);
  }

  function setRoundButtons() {
    roundList.replaceChildren();
    for (const round of report.rounds) {
      const button = el("button", "round-button" + (setupIsKnown(round) ? "" : " is-unknown"));
      button.type = "button";
      button.dataset.roundId = round.id;
      button.setAttribute("aria-pressed", "false");
      const source = report.real && report.multi ? "Recording " + round.sourceOrdinal + " · " + round.match : round.match;
      button.append(el("span", "round-button-match", source),
        el("strong", "", "R" + round.round));
      if (!setupIsKnown(round) && (!report.real || report.teamCohort)) {
        button.append(el("span", "round-button-badge", "Unknown"));
      }
      button.addEventListener("click", () => selectRound(round));
      roundList.append(button);
    }
  }

  function signal(value) {
    const [kind, label] = value === true ? ["yes", "Yes"] : value === false ? ["no", "No"] : ["unknown", "Unknown"];
    return el("span", "signal signal--" + kind, label);
  }

  function exactReplayPin(round, id, tick) {
    if (typeof id !== "string" || !Number.isInteger(tick) || tick < 0) return null;
    const matches = round.moments?.filter(moment => moment.id === id || moment.tick === tick);
    return matches?.length === 1 && matches[0].id === id && matches[0].tick === tick ? matches[0] : null;
  }

  function storyTime(round, tick) {
    const start = round.source?.freezeEndTick;
    const rate = round.source?.tickRate;
    return Number.isInteger(tick) && Number.isInteger(start) && tick >= start && Number.isFinite(rate) && rate > 0
      ? "+" + ((tick - start) / rate).toFixed(1) + " s" : Number.isInteger(tick) ? "tick " + tick : "";
  }

  function storyPerson(round, id, snapshot) {
    const player = getRoster(round).find(p => p.id === String(id)) || snapshot;
    const label = player?.label || player?.name || "Unknown player";
    return ["T", "CT"].includes(player?.side) ? label + " (" + player.side + ")" : label;
  }

  function storyContact(round, kind, field) {
    const record = round.contacts;
    const items = record?.[field];
    if (record?.coverage?.[kind] !== "observed" || !Array.isArray(items) || !items.length ||
        !Number.isInteger(items[0]?.tick) || items[0].tick < 0 ||
        items.some(item => item?.tick !== items[0].tick)) return null;
    const event = items[0];
    const tied = items.length > 1;
    const location = event.victimPosition?.positionSampleTick === event.tick
      ? event.victimPosition.nativeCallout : null;
    const description = tied ? items.length + " opposing events at the same tick; order unknown"
      : storyPerson(round, event.attackerId, event.attackerPosition) + " → " +
        storyPerson(round, event.victimId, event.victimPosition) + (location ? " at " + location : "");
    return {label: description, tick: event.tick};
  }

  function storyUtility(round, side) {
    const option = teamEvidence(round, side);
    const items = Array.isArray(option?.utility) ? option.utility : side === round.side && Array.isArray(round.utility)
      ? round.utility : [];
    function first(stage, field) {
      const events = items.filter(item => item[stage] === true &&
        Number.isInteger(item[field]) && item[field] >= 0).sort((a,b) => a[field] - b[field]);
      if (!events.length) return null;
      const item = events[0];
      const tick = item[field];
      const ties = events.filter(event => event[field] === tick);
      return {
        tick,
        label: ties.length > 1 ? ties.length + " utility events at one tick; order unknown"
          : [item.player, item.item].filter(Boolean).join(" · ") || "Recorded utility",
      };
    }
    return {release: first("thrown", "throwTick"), effect: first("detonated", "detonationTick")};
  }

  function verifiedTenSecondPin(round, sample) {
    const source = round.source;
    const target = sample.targetTick;
    const freeze = source?.freezeEndTick;
    const rate = source?.tickRate;
    const end = source?.roundEndTick;
    if (sample.tickClock !== "demo" || source?.tickClock !== "demo" || !Number.isSafeInteger(target) ||
        !Number.isSafeInteger(freeze) || !Number.isSafeInteger(rate) || !Number.isSafeInteger(end) ||
        rate <= 0 || target !== freeze + 10 * rate || target >= end || sample.sampleTick !== target ||
        typeof sample.moment !== "string" || !sample.moment) return null;
    const pins = round.moments.filter(moment => moment.id === sample.moment || moment.tick === target);
    return pins.length === 1 && pins[0].id === sample.moment && pins[0].tick === target ? pins[0] : null;
  }

  function tenSecondLabels(sample, pin, side) {
    const counts = sample.counts;
    if (!counts || !["roster", "alive", "dead", "labeled", "unknown"].every(
      key => Number.isInteger(counts[key]) && counts[key] >= 0 && counts[key] <= 10) ||
      counts.alive + counts.dead + counts.unknown !== counts.roster || counts.labeled > counts.alive ||
      !Array.isArray(sample.labels) || sample.labels.length > 10 ||
      !["observed", "unknown"].includes(sample.status)) return null;
    const names = new Map();
    for (const label of sample.labels) {
      if (typeof label?.nativeCallout !== "string" || !label.nativeCallout ||
          typeof label.callout !== "string" || !label.callout ||
          !Number.isInteger(label.count) || label.count < 1 || label.count > 10) return null;
      const key = JSON.stringify([label.nativeCallout, label.callout]);
      if (names.has(key)) return null;
      names.set(key, label.count);
    }
    const seen = new Set();
    const recorded = new Map();
    for (const player of pin.players || []) {
      if (player?.side !== side || player.isAlive !== true || !player.nativeCallout || !player.callout) continue;
      if (typeof player.id !== "string" || !player.id || seen.has(player.id)) return null;
      seen.add(player.id);
      const key = JSON.stringify([player.nativeCallout, player.callout]);
      recorded.set(key, (recorded.get(key) || 0) + 1);
    }
    if (seen.size !== counts.labeled || names.size !== recorded.size ||
        [...names].some(([key, count]) => recorded.get(key) !== count)) return null;
    return {
      counts,
      observed: sample.status === "observed" && sample.known === true && counts.roster === 5 &&
        counts.unknown === 0 && counts.alive > 0 && counts.alive === counts.labeled,
      labels: sample.labels.map(label => label.count + " " + label.callout),
    };
  }

  function tenSecondContact(round, sample) {
    const relation = sample.firstOpposingDamage;
    const tick = relation?.tick;
    const events = round.contacts?.firstDamage;
    if (round.contacts?.coverage?.damage !== "observed" || !Number.isSafeInteger(tick) ||
        !Array.isArray(events) || !events.length || events.some(event => event.tick !== tick) ||
        !exactReplayPin(round, relation.moment, tick)) return "";
    const target = sample.targetTick;
    if (tick < target && relation.relation === "before_snapshot") return "First recorded opposing damage was before this sample.";
    if (tick > target && relation.relation === "after_snapshot") return "First recorded opposing damage was after this sample.";
    if (tick === target && relation.relation === "at_snapshot") return "First recorded opposing damage shares this tick; event order is unknown.";
    return "";
  }

  function activePairedEvidence() {
    if (!currentRound || report?.mode !== "regulation" || resultPanel.hidden ||
        $("replay-panel").hidden || scoutMode.value !== "regulation" ||
        $("regulation-round").value !== currentRound.id || $("route-team").value !== focusSide ||
        $("route-player").value || focusPlayerId) return null;
    return {report, round:currentRound, generation:inputGeneration, mapKey:$("batch-map").value,
      teamKey:$("batch-team").value, side:focusSide, sideFilter:$("regulation-side").value, focusPlayerId};
  }

  function resetOpeningComparison() {
    openingComparison = null;
    const box = $("opening-comparison");
    box.hidden = true;
    box.replaceChildren();
    $("setup-snapshot-title").textContent = "Setup at +10 s";
    $("setup-snapshot-note").textContent = "Native demo labels at one time, not a hold or a called setup.";
  }

  function showOpeningComparison(round, side, pin) {
    const api = window.BobbyPairedEvidence;
    const pair = api?.opening(activePairedEvidence());
    if (!pair || pair.scope.round !== round || pair.scope.side !== side || pair.b !== pin) return false;
    const box = $("opening-comparison");
    const table = el("table", "opening-samples");
    table.append(el("caption", "sr-only", "Same " + side + " players at two exact samples"));
    const head = table.createTHead().insertRow();
    const group = el("th", "", "Same players");
    group.scope = "col";
    head.append(group);
    for (const [offset, exact] of [[5, pair.a], [10, pair.b]]) {
      const cell = el("th");
      cell.scope = "col";
      const button = el("button", "event-link", "See +" + offset + " s");
      button.type = "button";
      button.append(el("span", "", "tick " + exact.tick));
      button.dataset.openingSeconds = String(offset);
      button.dataset.momentId = exact.id;
      button.addEventListener("click", event => {
        const origin = event.currentTarget;
        if (openingComparison !== pair || !box.contains(origin) || !evidenceTargetVisible(origin) ||
            !$("setup-snapshot-details").open || $("setup-snapshot-details").dataset.snapshotState !== "observed") return;
        const latest = api.resolveOpening(pair, activePairedEvidence(), offset);
        if (latest === exact) jumpFromEvidence(round, latest, origin);
      });
      cell.append(button);
      head.append(cell);
    }
    const body = table.createTBody();
    for (const record of pair.groups) {
      const row = body.insertRow(), count = el("th", "", record.count + " players");
      count.scope = "row";
      row.append(count, el("td", "", record.from), el("td", "", record.to));
    }
    openingComparison = pair;
    box.replaceChildren(table);
    box.hidden = false;
    $("setup-snapshot-title").textContent = "Compare +5 s and +10 s";
    $("setup-snapshot-note").textContent = "Two recorded samples, not the path between them or a called play.";
    return true;
  }

  function setTenSecondSetup(round, side) {
    resetOpeningComparison();
    const details = $("setup-snapshot-details");
    const status = $("setup-snapshot-status");
    const readout = $("setup-snapshot-readout");
    const contact = $("setup-snapshot-contact");
    const jump = $("setup-snapshot-jump");
    const unavailable = $("pistol-snapshot-status");
    unavailable.textContent = "";
    unavailable.hidden = true;
    const observations = teamEvidence(round, side)?.setupSnapshots;
    const matching = report.real && ["CT", "T"].includes(side) && Array.isArray(observations)
      ? observations.filter(sample => sample?.offsetSeconds === 10) : [];
    details.hidden = !matching.length;
    jump.hidden = true;
    jump.onclick = null;
    delete jump.dataset.momentId;
    jump.textContent = "See +10 s sample";
    contact.hidden = true;
    contact.textContent = "";
    status.textContent = "";
    readout.textContent = "";
    delete details.dataset.snapshotState;
    if (!matching.length) {
      details.open = false;
      return;
    }
    const sample = matching.length === 1 ? matching[0] : null;
    const pin = sample && verifiedTenSecondPin(round, sample);
    const data = pin && tenSecondLabels(sample, pin, side);
    details.dataset.snapshotState = data?.observed ? "observed" : data && data.labels.length ? "partial" : "unknown";
    if (!data) {
      status.textContent = "Unknown at +10 s · " + side;
      readout.textContent = sample?.reason === "score_at_or_before_snapshot" &&
        Number.isSafeInteger(round.source?.roundEndTick) && round.source.roundEndTick <= sample.targetTick
        ? "No live sample; the round had reached its scoring tick."
        : "No verified exact +10 s player sample.";
      if (report.mode !== "regulation") {
        details.hidden = true;
        details.open = false;
        unavailable.textContent = status.textContent + ". " + readout.textContent;
        unavailable.hidden = false;
      }
      return;
    }
    const {counts, labels, observed} = data;
    status.textContent = (observed ? "Observed +10 s sample" : labels.length ?
      "Setup unknown · partial +10 s sample" : "Setup unknown at +10 s") + " · " + side;
    readout.textContent = [
      labels.length ? (observed ? "" : "Readable labels: ") + labels.join(" / ") + "." : "",
      counts.labeled + " of " + counts.alive + " observed living players labeled · " + counts.dead + " recorded dead" +
        (counts.unknown ? " · " + counts.unknown + " unreadable roster observations" : "") + ".",
    ].filter(Boolean).join(" ");
    contact.textContent = tenSecondContact(round, sample);
    contact.hidden = !contact.textContent;
    if (observed && showOpeningComparison(round, side, pin)) return;
    if (labels.length) {
      jump.hidden = false;
      jump.dataset.momentId = pin.id;
      jump.textContent = "See +10 s sample · tick " + pin.tick;
      jump.onclick = event => jumpFromEvidence(round, pin, event.currentTarget);
    }
  }

  function resetOpeningHit() {
    openingHit = null;
    const details = $("opening-hit");
    details.open = false;
    details.hidden = true;
    $("opening-hit-content").replaceChildren();
  }

  function setOpeningHit() {
    resetOpeningHit();
    const api = window.BobbyPairedEvidence;
    const pair = api?.openingHit?.(activePairedEvidence());
    if (!pair) return;  // Missing evidence is not evidence of no follow-up.
    const details = $("opening-hit"), box = $("opening-hit-content");
    const elapsed = (pair.elapsed / pair.scope.rate).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    box.append(el("p", "opening-hit-proof", "A " + pair.scope.side + " teammate dealt " + pair.damage +
      " damage " + elapsed + " s later. The killer had " + pair.remaining + " HP left after that hit."));
    const buttons = el("div", "trade-story-actions");
    for (const [which, label, exact] of [["initial", "Opening kill", pair.a], ["response", "Teammate hit", pair.b]]) {
      const button = el("button", "event-link story-action", label + " · tick " + exact.tick);
      button.type = "button";
      button.dataset.hitEndpoint = which;
      button.dataset.momentId = exact.id;
      button.addEventListener("click", event => {
        const origin = event.currentTarget;
        if (openingHit !== pair || !details.open || !box.contains(origin) || !evidenceTargetVisible(origin)) return;
        const latest = api.resolveHit(pair, activePairedEvidence(), which);
        if (latest === exact) jumpFromEvidence(pair.scope.round, latest, origin);
      });
      buttons.append(button);
    }
    openingHit = pair;
    box.append(buttons);
    details.hidden = false;
  }

  // Full-round timing can extend beyond the opening utility window.
  function resetFlashWindow() {
    flashWindowVersion = null;
    const details = $("flash-window");
    details.open = false;
    details.hidden = true;
    $("flash-window-content").replaceChildren();
  }

  function setFlashWindow() {
    resetFlashWindow();
    const api = window.BobbyFlashImpact;
    const records = api?.followups?.(activePairedEvidence());
    if (!records?.length) return;
    const version = {}, round = currentRound;
    flashWindowVersion = version;
    const details = $("flash-window"), box = $("flash-window-content");
    const card = el("div", "flash-window-example");
    const picker = records.length > 1 ? el("select") : null;
    if (picker) {
      card.setAttribute("aria-live", "polite");
      const label = el("label", "flash-window-picker", "Recorded example");
      records.forEach((item, i) => {
        const role = item.role === "thrower" ? "Thrower" : "Teammate";
        const option = el("option", "", (i + 1) + " · " + role + " · " + item.damage + " dmg · tick " + item.hitTick);
        option.value = String(i);
        picker.append(option);
      });
      picker.addEventListener("change", show);
      label.append(picker);
      box.append(label);
    }
    box.append(card);
    function show() {
      if (flashWindowVersion !== version) return;
      card.replaceChildren();
      const record = records[picker ? picker.selectedIndex : 0];
      if (!record) return;
      const actor = record.role === "thrower" ? "The thrower" : "A teammate";
      const seconds = value => value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
      const gap = seconds(record.elapsedTicks / record.tickRate), duration = seconds(record.duration);
      // Do not display a rounded hit time equal to the exclusive window limit.
      const timing = gap === duration ? record.elapsedTicks + (record.elapsedTicks === 1 ? " tick" : " ticks") +
        " after detonation, before the reported window ended."
        : gap + " s after detonation · " + duration + " s recorded window.";
      card.append(el("p", "flash-window-fact", record.side + " · " + actor +
        " dealt " + record.damage + " damage to an opponent listed in this flash event."), el("p", "story-proof", timing));
      const actions = el("div", "trade-story-actions");
      for (const [key, label, tick] of [["flash", "Detonation", record.flashTick], ["hit", "Damage", record.hitTick]]) {
        const button = el("button", "event-link story-action", label + " · tick " + tick);
        button.type = "button";
        button.dataset.flashEndpoint = key;
        button.dataset.momentId = "tick-" + tick;
        button.addEventListener("click", event => {
          const origin = event.currentTarget;
          if (flashWindowVersion !== version || !details.open || !card.contains(origin) ||
              !evidenceTargetVisible(origin) || (picker && records[picker.selectedIndex] !== record)) return;
          const exact = api.resolveFollowup(record, activePairedEvidence(), key);
          if (exact) jumpFromEvidence(round, exact, origin);
        });
        actions.append(button);
      }
      card.append(actions, el("p", "story-proof", "Timing alone doesn’t show what the opponent could see."));
    }
    show();
    details.hidden = false;
  }

  function activeTradeStory() {
    return currentRound && !resultPanel.hidden ? {
      report, round: currentRound, side: focusSide || currentRound.side, generation: inputGeneration,
    } : null;
  }

  function resetTradeStory() {
    resetOpeningHit();
    resetFlashWindow();
    window.BobbyPrivateTradeStory?.reset($("trade-story"), $("trade-story-content"));
  }

  function setRoundStory(round) {
    const section = $("round-story"), list = $("round-story-list"), gaps = $("story-gaps");
    section.hidden = false;
    list.replaceChildren();
    const unknown = [], notRecorded = [];
    const pistol = report.mode !== "regulation";
    $("story-heading").textContent = pistol ? "Round setup" : "Round story";
    const context = $("utility-timing-note");
    context.textContent = "";
    context.hidden = true;
    function row(label) {
      const block = el("div", "story-row"), detail = el("dd", "");
      block.append(el("dt", "", label), detail);
      list.append(block);
      return detail;
    }
    const side = report.real ? (focusSide || round.side) : round.side || "CT";
    setTenSecondSetup(round, side);
    const setup = report.real ? teamEvidence(round, side) : round;
    if (setup?.known === true && typeof setup.setup === "string" && setup.setup.trim()) {
      const tick = round.source?.snapshotTick;
      const start = round.source?.freezeEndTick, rate = round.source?.tickRate;
      const fiveSeconds = report.real && Number.isInteger(tick) && Number.isInteger(start) &&
        Number.isFinite(rate) && tick === start + 5 * rate;
      const detail = row(fiveSeconds ? "Setup at +5 s" : report.real ? "Setup snapshot" : "Sample setup");
      detail.append(el("strong", "", setup.setup),
        el("span", "story-proof", report.real ? side + " · one observed snapshot" : "Synthetic example"));
    } else if (pistol) {
      row("Opening setup").textContent = "Setup not verified.";
    } else unknown.push("opening setup");

    const damage = report.real ? storyContact(round, "damage", "firstDamage") : null;
    const kill = report.real ? storyContact(round, "kill", "firstKill") : null;
    if (!pistol && (damage || kill)) {
      const detail = row("First contact");
      const show = (event, label, primary) => {
        if (!event) return;
        detail.append(el("span", primary ? "" : "story-proof", label + ": " + event.label + " · " + storyTime(round, event.tick)));
      };
      show(damage, "Opposing damage", true);
      show(kill, "Enemy kill", !damage);
      if (damage && kill && damage.tick === kill.tick) {
        detail.append(el("span", "story-proof", "Same recorded tick; event order not verified."));
      }
    }
    if (!damage) (round.contacts?.coverage?.damage === "none_observed" ? notRecorded : unknown).push("first opposing damage");
    if (!kill) (round.contacts?.coverage?.kill === "none_observed" ? notRecorded : unknown).push("first enemy kill");

    const {release, effect} = storyUtility(round, side);
    if (release || effect) {
      const event = release || effect, stage = release ? "Release" : "Effect";
      const detail = pistol ? context : row("Opening utility");
      context.hidden = !pistol;
      detail.append(el("span", "", stage + ": " + event.label + " · " + storyTime(round, event.tick)));
      if (damage && release && typeof round.source?.tickClock === "string") {
        const relation = release.tick < damage.tick ? "before" : release.tick > damage.tick ? "after" : "on the same tick as";
        detail.append(el("span", "story-proof", "Release " + relation + " first opposing damage" +
          (release.tick === damage.tick ? "; order unknown." : ".")));
      }
      if (release && effect) {
        detail.append(el("span", "story-proof", "First recorded effect: " + storyTime(round, effect.tick) + ". Not linked to that release."));
      }
      if (damage && Number.isInteger(round.source?.openingEndTick) && damage.tick > round.source.openingEndTick) {
        detail.append(el("span", "story-proof", "Opening utility checked only through " + storyTime(round, round.source.openingEndTick) + "."));
      }
    } else unknown.push("opening utility release or effect");
    if (!list.children.length) row("Opening").textContent = "No verified opening facts to summarize.";
    gaps.textContent = [unknown.length ? "Not verified: " + unknown.join(", ") + "." : "",
      notRecorded.length ? "Not recorded in the checked window: " + notRecorded.join(", ") + "." : ""].filter(Boolean).join(" ");
    gaps.hidden = pistol || !gaps.textContent;
    setOpeningHit();
    setFlashWindow();
    window.BobbyPrivateTradeStory?.render({
      details: $("trade-story"), content: $("trade-story-content"),
      active: activeTradeStory, create: el, api: window.BobbyPrivateTradeReplay, jump: jumpFromEvidence,
    });
  }

  // A finding with several examples displays the selected example only.
  // This never lists generic replay samples or opens a different finding.
  function chooseEvidenceExample(box, title, items, caption, render) {
    const selected = el("div", "evidence-example");
    if (items.length === 1) {
      box.append(selected);
      render(selected, items[0]);
      return;
    }
    const label = el("label", "evidence-choice", title);
    const picker = el("select");
    items.forEach((item, index) => {
      const option = el("option", "", caption(item));
      option.value = String(index);
      picker.append(option);
    });
    label.append(picker);
    box.append(label, selected);
    function show() {
      const example = items[picker.selectedIndex];
      selected.replaceChildren();
      if (example) render(selected, example);
    }
    picker.addEventListener("change", () => {
      if (!picker.isConnected || !evidenceTargetVisible(picker)) return;
      if (selected.contains(evidenceAnchor?.origin)) clearEvidenceAnchor();
      show();
    });
    show();
  }

  function setContacts(round) {
    const panel = $("contact-panel");
    const box = $("contact-evidence");
    panel.hidden = !report.real;
    box.replaceChildren();
    if (!report.real) return;
    const contact = round.contacts;
    if (!contact || typeof contact !== "object") {
      box.append(el("p", "empty-utility", "Enemy contact evidence is unavailable for this recording."));
      return;
    }
    const sections = [
      ["damage", "firstDamage", "First enemy damage", "enemy damage"],
      ["kill", "firstKill", "First enemy kill", "enemy kill"],
      ["finalKill", "finalKills", "Enemy kills on scoring tick", "enemy kill on the scoring tick"],
    ];
    const notes = [];
    for (const [kind, key, label, description] of sections) {
      if (kind === "finalKill" && !Object.hasOwn(contact, key) && !Object.hasOwn(contact.coverage || {}, kind)) continue;
      const coverage = contact.coverage?.[kind];
      const events = Array.isArray(contact[key]) ? contact[key].filter(event =>
        Number.isSafeInteger(event?.tick) && event.tick >= 0) : [];
      if (coverage !== "observed" || !events.length) {
        notes.push(label + (coverage === "none_observed"
          ? ": none recorded in the checked window." : ": not verified."));
        continue;
      }
      const group = el("details", "workbench-details scoped-evidence");
      group.dataset.contactGroup = kind;
      group.setAttribute("name", "round-finding");
      group.append(el("summary", "", label));
      if (events.length > 1) {
        const oneTick = events.every(event => event.tick === events[0].tick);
        group.append(el("p", "story-proof", events.length + (oneTick
          ? " events share this recorded tick; their order is not inferred."
          : " recorded events; select one to review.")));
      }
      function contactText(event) {
        const attacker = storyPerson(round, event.attackerId, event.attackerPosition);
        const victim = storyPerson(round, event.victimId, event.victimPosition);
        const weapon = typeof event.weapon === "string" && event.weapon ? " · " + event.weapon : "";
        const healthDamage = event.damageHealth ?? event.healthDamage ?? event.damage;
        const amount = kind === "damage" && Number.isInteger(healthDamage)
          ? " · " + healthDamage + " HP" : "";
        return attacker + " → " + victim + weapon + amount + " · tick " + event.tick;
      }
      chooseEvidenceExample(group, "Recorded " + description, events, contactText, (body, event) => {
        const text = contactText(event);
        body.append(el("p", "story-proof", text));
        const moment = exactReplayPin(round, event.moment, event.tick);
        if (!moment) {
          body.append(el("p", "story-proof", "Exact replay sample unavailable."));
          return;
        }
        const button = proofJump(round, moment, "See " + label.toLowerCase(), {
          contactKind: kind, contactTick: String(event.tick),
        }, {...event, uiKind: kind});
        button.setAttribute("aria-label", "See " + label.toLowerCase() + " · " + text);
        body.append(button);
      });
      box.append(group);
    }
    if (notes.length) box.append(el("p", "story-proof missing-proof", notes.join(" ")));
  }

  function proofJump(round, pin, title, data = {}, contact = null) {
    const button = el("button", "event-link story-action", title);
    button.type = "button";
    Object.assign(button.dataset, {momentId: pin.id, ...data});
    button.addEventListener("click", click => jumpFromEvidence(round, pin, click.currentTarget, contact));
    return button;
  }

  function flashImpacts(utility, round) {
    if (!report.real || utility.item !== "Flashbang" ||
        !Array.isArray(utility.flashImpacts) || !utility.flashImpacts.length ||
        typeof window.BobbyFlashImpact?.displayImpact !== "function") return [];
    const counts = new Map();
    for (const effect of utility.flashImpacts) {
      const reference = effect?.effectRef;
      counts.set(reference, (counts.get(reference) || 0) + 1);
    }
    const nativeRows = new Map();
    if (Array.isArray(utility.evidence?.effect)) for (const effect of utility.evidence.effect) {
      if (effect?.source === "flashbang_detonate" && Number.isSafeInteger(effect.tick)) {
        nativeRows.set(effect.tick, (nativeRows.get(effect.tick) || 0) + 1);
      }
    }
    const unique = utility.flashImpacts.filter(effect => counts.get(effect?.effectRef) === 1);
    const perTick = new Map();
    for (const effect of unique) {
      const tick = effect?.detonationTick;
      perTick.set(tick, (perTick.get(tick) || 0) + 1);
    }
    return unique.filter(effect =>
      perTick.get(effect?.detonationTick) <= (nativeRows.get(effect?.detonationTick) || 0))
      .map(effect => window.BobbyFlashImpact.displayImpact(effect, round, utility)).filter(Boolean);
  }

  function setUtility(round) {
    const otherSide = report.real && focusSide && focusSide !== round.side;
    const focus = report.real ? teamEvidence(round, focusSide || round.side) : null;
    $("round-summary").textContent = focus?.summary || (otherSide
      ? "Showing recorded " + focusSide + " samples and any available utility. Unobserved stages stay unknown."
      : round.summary || "No reviewed summary for this round.");
    const box = $("utility-list");
    const utilityPanel = $("utility-panel");
    box.replaceChildren();
    const roster = getRoster(round);
    const provided = focus?.utility || round.utility;
    const utilities = Array.isArray(provided) ? provided.filter(utility => {
      if (!report.real || !focusSide) return true;
      const matched = roster.filter(p => p.id === (utility.player_id || utility.playerId) || p.label === utility.player);
      const side = utility.side || (matched.length === 1 ? matched[0].side : focus?.side || round.side);
      return side === focusSide;
    }) : [];
    utilityPanel.hidden = !utilities.length;
    if (!utilities.length) {
      utilityPanel.open = false;
      box.append(el("p", "empty-utility", "No utility evidence in this round. No evidence doesn’t mean no utility."));
      return;
    }

    const stages = [
      ["bought", "Bought", "purchaseTick"], ["carried", "Carried", "carryTick"],
      ["thrown", "Thrown", "throwTick"],
    ];
    if (report.real) stages.push(["detonated", "Detonated", "detonationTick"]);
    const caption = item => [item.item, item.player].filter(Boolean).join(" · ");
    chooseEvidenceExample(box, "Utility example", utilities, caption, (body, utility) => {
      const table = el("table", "utility-table" + (report.real ? " utility-table--recorded" : ""));
      table.setAttribute("aria-label", "Recorded utility stages");
      const labels = table.createTHead().insertRow();
      const row = table.createTBody().insertRow();
      const item = el("th", "utility-item", utility.item);
      item.scope = "row";
      item.append(el("span", "utility-actor", [utility.player, utility.position].filter(Boolean).join(" · ")));
      row.append(item);
      for (const label of ["Item / player", ...stages.map(stage => stage[1])]) {
        const th = el("th", "", label);
        th.scope = "col";
        labels.append(th);
      }
      for (const [key, label, field] of stages) {
        const cell = el("td");
        cell.append(signal(utility[key]));
        if (report.real && Number.isSafeInteger(utility[field])) {
          cell.append(el("span", "utility-actor", "Tick " + utility[field]));
        }
        row.append(cell);
      }
      body.append(table);
      if (!report.real) {
        const moment = round.moments?.find(m => m.id === utility.moment);
        if (moment) body.append(proofJump(round, moment, "See " + utility.item + " sample"));
        return;
      }

      const pin = field => exactReplayPin(round, utility.evidenceMoments?.[field], utility[field]);
      const release = pin("throwTick");
      const effect = pin("detonationTick");
      const observations = flashImpacts(utility, round);
      const actions = el("div", "trade-story-actions utility-example-actions");
      body.append(actions);
      if (release) actions.append(proofJump(round, release, "See throw"));
      if (observations.length) {
        const effects = el("div", "utility-flash-impact");
        body.append(effects);
        chooseEvidenceExample(effects, "Recorded flash effect", observations,
          impact => impact.label + " · tick " + impact.tick, (shown, result) => {
            shown.append(el("span", "utility-actor", result.label));
            if (result.duration) shown.append(el("span", "utility-actor", result.duration));
            const exact = result.known && exactReplayPin(round, result.momentId, result.tick);
            if (exact && exact !== release) {
              const button = proofJump(round, exact, "See detonation", {flashImpactTick: String(result.tick)});
              button.setAttribute("aria-label", result.label + "; see detonation at tick " + result.tick);
              shown.append(button);
            }
            else if (effect && effect !== release && effect.tick === result.tick) {
              shown.append(proofJump(round, effect, "See detonation"));
            }
          });
      } else if (effect && effect !== release) actions.append(proofJump(round, effect, "See detonation"));
      if (!release && !effect && !observations.length) {
        // The timing strip never duplicates purchase/carry/throw/detonation.
        // If there's no throw or effect, one verified inventory sample suffices.
        const carry = pin("carryTick"), buy = pin("purchaseTick");
        if (carry || buy) actions.append(proofJump(round, carry || buy, carry ? "See carry sample" : "See purchase"));
      }
      actions.hidden = !actions.children.length;
    });
  }

  function setReplayLabel(round, momentId) {
    const chosen = round.moments?.find((moment) => moment.id === momentId);
    const recording = report.real && report.multi ? "Recording " + round.sourceOrdinal : "";
    $("selected-round").textContent = [recording, round.match, "Round " + round.round, chosen?.label].filter(Boolean).join(" · ");
    $("replay-map").textContent = round.map || report.map;
    replayMomentId = momentId;
    if (report.real) {
      const map = window.BobbyLibrary.mapMeta(round.mapKey);
      const profile = window.BobbyLibrary.projectionFor(round);
      $("replay-foot").textContent = window.BobbySetposRadar?.backdropProfile?.(round)
        ? "The background illustration and replay position alignment are checked separately."
        : window.BobbySetposRadar?.profile(round, profile)
        ? "This replay can show an authored, north-up minimap. The coordinate grid remains available if artwork can’t load. It isn't official game radar."
        : profile === "candidate"
        ? "Candidate coordinate grid for recorded patch " + map.candidatePatch +
          ". This is not in-game radar. Native callouts are recorded labels, not verified map regions."
        : profile === "verified" ? "Recorded positions on a north-up coordinate grid, not in-game radar. Callout samples do not prove a hold or intended play."
        : "No verified projection for this recording’s patch. Recorded ticks, native labels and exact event links remain available.";
      setRouteNote(round, chosen);
    }
  }

  function clearEvidenceAnchor() {
    evidenceAnchor = null;
    if (replayBack) replayBack.hidden = true;
  }

  function evidenceTargetVisible(node) {
    if (!node?.isConnected || node.disabled || node.closest("[hidden], [inert], details:not([open])") ||
        !node.getClientRects().length) return false;
    if (node.checkVisibility) return node.checkVisibility({visibilityProperty: true, opacityProperty: true});
    return window.getComputedStyle(node).visibility === "visible";
  }

  function sameEvidenceScope(anchor) {
    return Boolean(anchor && report && anchor.report === report && anchor.round === currentRound &&
      anchor.generation === inputGeneration && !resultPanel.hidden && !$("replay-panel").hidden);
  }

  function jumpFromEvidence(round, pin, origin, contact = null) {
    if (!report || currentRound !== round || !pin || !evidenceTargetVisible(origin)) return;
    // A duplicated ID would make renderViewer seek a different sample.
    const candidates = round.moments?.filter(moment => moment.id === pin.id);
    if (candidates?.length !== 1 || candidates[0] !== pin) return;
    clearEvidenceAnchor();
    if (replayBack && replayStacked.matches && evidenceTargetVisible(origin)) {
      // Capture the exact rendered source-round, not an ordinal, filename, or
      // tick that another capture in the same report could share.
      evidenceAnchor = {generation: inputGeneration, report, round, origin};
      replayBack.hidden = false;
    }
    renderViewer(round, pin.id, contact);
    $("replay-heading").focus();
  }

  function backToEvidence() {
    const anchor = evidenceAnchor;
    if (!replayStacked.matches || !sameEvidenceScope(anchor)) {
      clearEvidenceAnchor();
      return;
    }
    const pick = $("regulation-round");
    const fallback = report.mode === "regulation"
      ? pick?.value === currentRound.id ? pick : null
      : [...roundList.querySelectorAll('button[aria-pressed="true"]')]
        .find(button => button.dataset.roundId === String(currentRound.id));
    const target = evidenceTargetVisible(anchor.origin) ? anchor.origin
      : evidenceTargetVisible(fallback) ? fallback : null;
    clearEvidenceAnchor();
    if (!target) {
      // Do not scroll off-scope or strand keyboard focus on a hidden button.
      $("replay-heading").focus({preventScroll: true});
      return;
    }
    // Return focus and scroll only. Do not seek, rebuild the viewer, or reset
    // any player/side focus, even if the playhead moved after the evidence jump.
    target.focus({preventScroll: true});
    target.scrollIntoView({block: "center", inline: "nearest"});
  }

  function renderViewer(round, momentId, contact = null) {
    const selected = round.moments?.find((moment) => moment.id === momentId) || round.moments?.[0];
    setReplayLabel(round, selected?.id);
    radarPhase = "pending";
    setRadarDiagnostic(round, radarPhase);
    if (!window.BobbyViewer?.render) {
      viewer.replaceChildren(el("p", "empty-utility", "Viewer unavailable. Keep viewer.js beside index.html."));
      return;
    }
    window.BobbyViewer.render(viewer, round, selected?.id ?? null, (id) => {
      if (currentRound === round) {
        setReplayLabel(round, id);
        setRadarDiagnostic(round, radarPhase);
      }
    }, {
      focusPlayerId, focusSide, contact,
      onRadarStatus: phase => {
        if (currentRound === round) {
          radarPhase = phase;
          setRadarDiagnostic(round, radarPhase);
        }
      },
    });
  }

  function getRoster(round) {
    const valid = (p) => p && typeof p.id === "string" && ["CT", "T"].includes(p.side);
    const players = new Map();
    for (const p of round.roster || []) if (valid(p)) players.set(p.id, p);
    for (const moment of round.moments || []) {
      for (const p of moment.players || []) if (valid(p) && !players.has(p.id)) players.set(p.id, p);
    }
    return [...players.values()];
  }

  function resetPrepBrief() {
    ++prepBriefVersion;
    prepBriefText = "";
    $("prep-brief-controls").hidden = true;
    $("prep-brief-fallback").hidden = true;
    $("prep-brief-text").value = "";
    $("prep-brief-status").textContent = "";
    $("copy-prep-brief").disabled = true;
  }

  function isBriefPistol(round) {
    return [1, 13].includes(round?.round) &&
      (!round.source?.roundPhase || round.source.roundPhase === "regulation_pistol");
  }

  function observedSetupForBrief(round, side, expected) {
    if (!isBriefPistol(round)) return null;
    const source = round.source;
    const tick = source?.snapshotTick;
    if (!Number.isSafeInteger(tick) || !Number.isSafeInteger(source.freezeEndTick) ||
        !Number.isSafeInteger(source.tickRate) || source.tickRate <= 0 ||
        tick !== source.freezeEndTick + 5 * source.tickRate) return null;
    const view = teamEvidence(round, side);
    if (view?.known !== true || view.setup !== expected) return null;
    const exact = round.moments.find(moment => moment.tick === tick);
    const players = exact?.players?.filter(player => player.side === side && player.isAlive === true);
    if (players?.length !== 5 || new Set(players.map(player => player.id)).size !== 5 ||
        players.some(player => typeof player.id !== "string" || !player.id ||
          typeof player.nativeCallout !== "string" || !player.nativeCallout ||
          typeof player.callout !== "string" || !player.callout)) return null;
    const counts = new Map();
    for (const player of players) counts.set(player.callout, (counts.get(player.callout) || 0) + 1);
    const positions = [...counts.entries()].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
      .map(([place, players]) => ({place, players}));
    if (positions.map(({place, players}) => players + " " + place).join(", ") !== expected) return null;
    const support = source.tickClock === "demo" && Number.isSafeInteger(round.sourceOrdinal) && round.sourceOrdinal > 0
      ? {recording: round.sourceOrdinal, round: round.round, tick, clock: "demo"} : undefined;
    return {positions, support};
  }

  function knownRecordedTeam(name) {
    return typeof name === "string" && name.trim() && !/^(?:CT|T) team \(name unavailable\)$/.test(name);
  }

  function briefSample(rounds, verified) {
    const recordingOrdinals = [...new Set(rounds.map(round => round.sourceOrdinal))]
      .filter(n => Number.isSafeInteger(n) && n > 0).sort((a,b) => a - b);
    return recordingOrdinals.length ? {
      kind: "recorded", recordings: recordingOrdinals.length, recordingOrdinals,
      distinctMapMatches: verified || null, snapshotSeconds: 5,
    } : null;
  }

  function prepBriefInput() {
    if (!report?.real || !currentRound) return null;
    if (report.teamCohort) {
      const c = report.teamCohort;
      if (!knownRecordedTeam(report.focusTeam) || !c.eligible || !c.mapKey) return null;
      const sample = briefSample(c.rounds, c.verifiedEligible === c.eligible ? c.eligible : null);
      if (!sample) return null;
      const patterns = [];
      for (const [label, observations] of c.rankings) {
        const rows = c.rounds.filter(round => round.cohortKnown && round.cohortSetup === label);
        if (observations !== rows.length || rows.length === 0) return null;
        const proofs = rows.map(round => observedSetupForBrief(round, "CT", label));
        if (proofs.some(proof => !proof)) return null;
        const positions = proofs[0].positions;
        const signature = JSON.stringify(positions);
        if (proofs.some(proof => JSON.stringify(proof.positions) !== signature)) return null;
        patterns.push({observations, positions, support: proofs.find(proof => proof.support)?.support});
      }
      return {map: c.mapKey, team: report.focusTeam, side: "CT", phase: "regulation_pistol", sample,
        coverage: {eligible: c.eligible, classified: c.classified, unknown: c.unknown}, patterns};
    }
    // Without an actual scoped cohort, copy a single verified source pistol
    // rather than suggesting a side- or match-wide tendency.
    const round = currentRound;
    const side = focusSide || round.side;
    if (!isBriefPistol(round) || !["CT", "T"].includes(side)) return null;
    const view = teamEvidence(round, side);
    const proof = view?.known === true && knownRecordedTeam(view.team)
      ? observedSetupForBrief(round, side, view.setup) : null;
    const sample = briefSample([round], null);
    if (!proof?.support || !sample) return null;
    return {map: round.mapKey, team: view.team, side, phase: "regulation_pistol", sample,
      coverage: {eligible: 1, classified: 1, unknown: 0},
      patterns: [{observations: 1, positions: proof.positions, support: proof.support}]};
  }

  function refreshPrepBrief() {
    resetPrepBrief();
    if (!window.BobbyPrepBrief?.buildPrepBrief) return;
    const input = prepBriefInput();
    if (!input) return;
    try {
      const output = window.BobbyPrepBrief.buildPrepBrief(input);
      if (typeof output === "string" && output.length) {
        prepBriefText = output;
        $("copy-prep-brief").disabled = false;
        $("prep-brief-controls").hidden = false;
      }
    } catch {
      // Inconsistent or unsafe evidence stays in the workbench; no draft is copied.
    }
  }

  async function copyPrepBrief(event) {
    if (!event.isTrusted || !prepBriefText) return;
    const text = prepBriefText;
    const version = prepBriefVersion;
    const status = $("prep-brief-status");
    const fallback = $("prep-brief-fallback");
    const field = $("prep-brief-text");
    fallback.hidden = true;
    field.value = "";
    status.textContent = "";
    try {
      if (typeof navigator.clipboard?.writeText !== "function") throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      if (prepBriefVersion !== version) return;
      status.textContent = "Prep Brief copied.";
    } catch {
      if (prepBriefVersion !== version) return;
      status.textContent = "Clipboard unavailable. Copy the text below manually.";
      field.value = text;
      fallback.hidden = false;
      field.focus();
      field.select();
    }
  }

  function teamEvidence(round, side) {
    return (Array.isArray(round.teamOptions) && round.teamOptions.find(option => option.side === side))
      || (round.side === side ? round : null);
  }

  function teamFor(round, side) {
    if (!side) return "";
    const explicit = teamEvidence(round, side)?.team || round.teams?.[side];
    if (typeof explicit === "string" && explicit.trim()) return explicit;
    const names = [...new Set(getRoster(round).filter(p => p.side === side)
      .map(p => p.team || p.teamName).filter(name => typeof name === "string" && name.trim()))];
    if (names.length === 1) return names[0];
    return side === round.side && report.real ? report.team : "";
  }

  function setRouteNote(round, moment) {
    const note = $("route-note");
    const overlay = round.source?.localOverlay;
    if (!focusPlayerId) {
      note.textContent = "Choose a player to trace their recorded samples." +
        (overlay ? " Local callout comparisons are available." : "");
      return;
    }
    const player = getRoster(round).find(p => p.id === focusPlayerId);
    const places = [];
    let sampleCount = 0;
    for (const item of round.moments || []) {
      const point = item.players?.find(p => p.id === focusPlayerId);
      if (point) {
        sampleCount++;
        const label = (point.callout || point.nativeCallout)?.trim();
        if (label && places.at(-1) !== label) places.push(label);
      }
    }
    const point = moment?.players?.find(p => p.id === focusPlayerId);
    const currentPlace = point ? point.callout || point.nativeCallout || "callout unknown" : "position not recorded at this moment";
    const evidence = point?.calloutEvidence;
    let local = "";
    if (overlay && evidence) {
      const names = Array.isArray(evidence.local_candidates)
        ? [...new Set(evidence.local_candidates.map(c => c?.name).filter(name => typeof name === "string"))] : [];
      const states = {
        interior: "inside region", boundary: "on boundary", overlap: "overlapping regions",
        height_unknown: "height unknown", outside: "outside local regions", invalid: "unavailable",
      };
      const state = states[evidence.local_status] || "unavailable";
      local = ". Native: " + (evidence.native || point.nativeCallout || "unknown") +
        " · Local overlay: " + (names.length ? names.join(" / ") + " (" + state + ")" : state) +
        (evidence.vertical_verified === false && names.length ? " · height not verified" : "");
    }
    note.textContent = (player?.label || focusPlayerId) + " · " + sampleCount +
      " samples · " + currentPlace + local + (places.length ? ". Recorded callouts: " + places.join(" → ") : "");
  }

  function setRouteSegments(round) {
    const panel = $("route-segments");
    const list = $("route-segments-list");
    const route = report.real && focusPlayerId && Array.isArray(round.routes) &&
      round.routes.find(entry => entry.id === focusPlayerId);
    panel.hidden = !route?.segments?.length;
    panel.open = false;
    list.replaceChildren();
    const choices = $("route-segment-proof");
    choices.replaceChildren();
    if (panel.hidden) return;
    $("route-segments-title").textContent = (route.label || focusPlayerId) +
      " · " + route.segments.length + " recorded timeline segments";
    function segmentLabel(segment) {
      return segment.status === "recorded" ? segment.callout || segment.nativeCallout || "Callout unknown"
        : segment.status === "not_alive" ? "Not alive in sampled data" : "Unknown position";
    }
    const rows = route.segments.map(segment => ({
      segment, label: segmentLabel(segment),
      pin: segment.status === "recorded" ? exactReplayPin(round, "tick-" + segment.startTick, segment.startTick) : null,
    }));
    for (const {segment, label} of rows) {
      const line = el("li");
      line.append(el("strong", "", label), document.createTextNode(" · ticks " + segment.startTick +
        (segment.endTick === segment.startTick ? "" : "–" + segment.endTick) +
        (Number.isInteger(segment.samples) ? " · " + segment.samples + " samples" : "")));
      list.append(line);
    }
    const eligible = rows.filter(row => row.pin);
    if (eligible.length) {
      chooseEvidenceExample(choices, "Recorded route segment", eligible,
        row => row.label + " · tick " + row.pin.tick, (box, row) => {
          box.append(proofJump(round, row.pin, "See " + row.label + " segment start"));
        });
    }
  }

  function setPlayers(round, keep = false) {
    const list = $("route-player");
    const previous = keep ? focusPlayerId : null;
    list.replaceChildren();
    const none = el("option", "", "All players on this side");
    none.value = "";
    list.append(none);
    for (const player of getRoster(round).filter(p => !focusSide || p.side === focusSide)) {
      const option = el("option", "", player.label || player.id);
      option.value = player.id;
      list.append(option);
    }
    if ([...list.options].some(option => option.value === previous)) list.value = previous;
    focusPlayerId = list.value || null;
  }

  function setRouteControls(round) {
    $("route-controls").hidden = !report.real;
    if (!report.real) return;
    const picker = $("route-team");
    picker.replaceChildren();
    const sides = [...new Set([
      ...getRoster(round).map(p => p.side),
      ...(Array.isArray(round.teamOptions) ? round.teamOptions.map(o => o.side) : []),
    ].filter(side => ["CT", "T"].includes(side)))].sort();
    if (!sides.length && round.side) sides.push(round.side);
    for (const side of sides) {
      const team = teamFor(round, side);
      const option = el("option", "", team && team !== side ? team + " (" + side + ")" : side);
      option.value = side;
      picker.append(option);
    }
    const requested = report.mode === "regulation" ? round.regulationSide || round.side
      : report.teamCohort ? "CT" : round.side;
    picker.value = sides.includes(requested) ? requested : sides[0] || "";
    focusSide = picker.value || null;
    setPlayers(round);
  }

  function selectRound(round) {
    clearEvidenceAnchor();
    currentRound = round;
    for (const id of ["round-evidence", "utility-panel", "setup-snapshot-details", "route-details", "route-segments"]) {
      $(id).open = false;
    }
    $("replay-panel").hidden = false;
    $("utility-panel").hidden = false;
    for (const button of roundList.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.roundId === String(round.id)));
    }
    setRouteControls(round);
    if (report.real) setFinding();
    setRouteSegments(round);
    setRoundStory(round);
    updateEconomyNote(round);
    setFirstKillProof(round);
    suppressDuplicateOpeningLink();
    $("round-evidence").hidden = false;
    $("route-details").hidden = !report.real;
    setContacts(round);
    setUtility(round);
    const opening = report.real ? round.openingMoment : setupIsKnown(round) ?
      (round.openingMoment || round.moments?.find((moment) => moment.id.endsWith("-settled"))?.id) : null;
    renderViewer(round, opening);
    refreshPrepBrief();
    say(round.match + ", round " + round.round + " selected.");
  }

  function presentScout(data) {
    clearEvidenceAnchor();
    resetLoadoutSetups();
    report = data;
    currentRound = null;
    $("replay-map").textContent = report.real && report.multi ? "" : report.map;
    $("scout-heading").textContent = report.real
      ? report.mode === "regulation" ? "Regulation round browser" : report.multi ? "CT pistol report" : "Pistol round study"
      : "CT pistol openings";
    const pill = $("source-pill");
    pill.className = "workbench-status" + (report.real ? " is-ready" : "");
    pill.textContent = report.real ? report.multi ? "Real demos" : "Real demo" : "Synthetic";
    $("replay-foot").textContent = report.real
      ? "Recorded positions on a north-up grid, not Valve radar assets. Parser-reported callouts do not prove a hold or an intended play."
      : "Schematic view from synthetic snapshots. Not a recorded demo or a claim about a real team.";
    $("welcome-panel").hidden = true;
    resultPanel.hidden = false;
    document.body.classList.add("has-scout");
    $("library-note").textContent = !report.real ? "Viewing the bundled synthetic sample, not a real match."
      : report.mode === "regulation" ? "Choose a map and optional filters, then open one verified source round."
      : report.multi ? "Recorded demos parsed locally. Choose a map and team to rank historical CT pistol snapshots."
      : "Reviewing recorded pistol evidence from " + report.sourceName + ". Parsed locally; no external upload.";
    $("batch-team-controls").hidden = !report.real;
    $("pistol-rounds").hidden = report.mode === "regulation";
    $("regulation-browser").hidden = report.mode !== "regulation";
    $("regulation-side").value = $("regulation-economy").value = $("regulation-first-kill").value = "";
    setRegulationScopeControls(report.mode === "regulation");
    $("batch-map-label").textContent = report.mode === "regulation" ? "Map" : "Map for CT report";
    $("batch-team-label").textContent = report.mode === "regulation" ? "Recorded team" : "Recorded team for CT report";
    $("batch-team-note").textContent = report.mode === "regulation"
      ? "One map at a time. Team and side come from the recording."
      : "One map and one exact recorded team name per report. Only the team’s historical CT pistol can count.";
    if (report.real) {
      const mapPicker = $("batch-map");
      mapPicker.replaceChildren();
      const prompt = el("option", "", "Choose map…");
      prompt.value = "";
      mapPicker.append(prompt);
      for (const map of report.batch.mapOptions) {
        const option = el("option", "", map.label);
        option.value = map.key;
        mapPicker.append(option);
      }
      report.focusMap = report.batch.mapOptions.length === 1 ? report.batch.mapOptions[0].key : "";
      mapPicker.value = report.focusMap;
      mapPicker.disabled = report.batch.mapOptions.length === 1;
      renderReportTeams();
    }
    if (report.mode === "regulation") recomputeRegulation();
    else refreshRoundList();
    setLibraryDisclosure();
    $("scout-heading").focus({preventScroll: !report.real});
    say(report.mode === "regulation" ? "Verified regulation rounds ready to browse." : report.real ? report.multi ? "Demos ready. Choose a map and recorded team for the CT report." : "Real demo ready. Recorded pistol evidence loaded."
      : "Synthetic scout ready. " + report.rounds.length + " CT pistol rounds loaded.");
  }

  function refreshRoundList() {
    clearEvidenceAnchor();
    currentRound = null;
    focusSide = null;
    focusPlayerId = null;
    replayMomentId = null;
    setRoundButtons();
    const first = report.real && !report.teamCohort ? report.rounds[0] : report.rounds.find(setupIsKnown) || report.rounds[0];
    if (!report.real || !first) setFinding();
    if (first) selectRound(first);
    else {
      $("utility-panel").hidden = true;
      $("contact-panel").hidden = true;
      resetPrepBrief();
      resetTradeStory();
      resetOpeningComparison();
      $("round-story").hidden = true;
      $("setup-snapshot-details").hidden = true;
      $("round-evidence").hidden = true;
      $("route-details").hidden = true;
      $("replay-panel").hidden = true;
      $("route-controls").hidden = true;
      $("route-segments").hidden = true;
      viewer.replaceChildren();
      roundList.append(el("p", "empty-utility", report.teamCohort ?
        "No source rounds to open for this team." : !report.focusMap ?
          "Select one map first." : "Select the team to show its source rounds."));
    }
    renderOpeningConversion();
  }

  const loadoutLabels = Object.freeze({
    full: "Rifle-heavy", strict_eco: "Minimal kit", mixed: "Mixed kit",
    unknown: "Unknown loadout", not_applicable: "Pistol round",
  });

  function gearLabel(round, side) {
    const classification = round.economy?.ruleset === "freeze-loadout-v1"
      ? round.economy.sides?.[side]?.classification : null;
    return Object.hasOwn(loadoutLabels, classification) ? classification :
      [1, 13].includes(round.round) ? "not_applicable" : "unknown";
  }

  function setLoadoutSetupText(id, value = "") {
    const element = $(id);
    if (!element) return;
    element.textContent = value;
    element.hidden = !value;
  }

  function resetLoadoutSetups() {
    loadoutSetupScope = null;
    resetLoadoutPrepBrief();
    const details = $("loadout-setups");
    if (!details) return;
    details.open = false;
    details.hidden = true;
    $("loadout-setups-summary").textContent = "+5 s setups by loadout";
    for (const field of ["gear-coverage", "coverage", "finding", "caveat", "example-note"]) {
      setLoadoutSetupText("loadout-setups-" + field);
    }
    const jump = $("loadout-setups-example");
    jump.hidden = true;
    jump.onclick = null;
    delete jump.dataset.momentId;
  }

  function sameLoadoutScope(a, b) {
    return Boolean(a && b && a.report === b.report && a.generation === b.generation &&
      a.mapKey === b.mapKey && a.team === b.team && a.side === b.side && a.gear === b.gear);
  }

  function resolveNativeLoadoutRound(scope, anchor) {
    if (!anchor || !Number.isInteger(anchor.captureIndex) || anchor.captureIndex < 0) return null;
    const group = scope.report.batch.groups.find(group => group.id === anchor.groupId && group.mapKey === scope.mapKey);
    if (group?.requiresReview !== false) return null;
    const capture = group.captures[anchor.captureIndex]?.report;
    const native = capture?.rounds.find(round => round.round === anchor.round);
    if (!native?.nativeRoundId || !capture.recording || capture.recording.mapKey !== scope.mapKey ||
        native.mapKey !== scope.mapKey || native.nativeRoundId !== capture.recording.sha256 + ":r" + native.round ||
        native.source?.tickClock !== "demo" || native.source?.roundPhase !== "regulation_buy") return null;
    const matching = native.teamOptions?.filter(option => option?.team === scope.team) || [];
    return matching.length === 1 && matching[0].side === scope.side ? native : null;
  }

  function resolveNativeLoadoutPin(scope, anchor) {
    const round = resolveNativeLoadoutRound(scope, anchor);
    if (!round || round.source.snapshotTick !== anchor.tick ||
        round.economy?.sampleTick !== anchor.freezeSampleTick || round.source.freezeEndTick !== anchor.freezeSampleTick ||
        gearLabel(round, scope.side) !== scope.gear || round.openingMoment !== anchor.momentId ||
        !Number.isSafeInteger(anchor.tick) || anchor.momentId !== "tick-" + anchor.tick) return null;
    const pins = round.moments.filter(moment => moment.id === anchor.momentId || moment.tick === anchor.tick);
    return pins.length === 1 && pins[0].id === anchor.momentId && pins[0].tick === anchor.tick
      ? {round, pin:pins[0]} : null;
  }

  function resolveLoadoutExample(scope, anchor, rounds) {
    if (!Array.isArray(rounds)) return null;
    const evidence = resolveNativeLoadoutPin(scope, anchor);
    if (!evidence) return null;
    const {round:native, pin} = evidence;
    // A logical round number is not a proof address. Keep the original
    // capture, native identity, source and exact sample together.
    const rows = rounds.filter(row => row.id === native.id && row.nativeRoundId === native.nativeRoundId &&
      row.source === native.source && row.moments === native.moments && row.regulationSide === scope.side);
    return rows.length === 1 ? {round:rows[0], pin} : null;
  }

  function resetLoadoutPrepBrief() {
    loadoutPrepBrief = null;
    const controls = $("loadout-prep-brief-controls");
    if (!controls) return;
    controls.hidden = true;
    $("copy-loadout-prep-brief").disabled = true;
    $("loadout-prep-brief-status").textContent = "";
    $("loadout-prep-brief-fallback").hidden = true;
    $("loadout-prep-brief-text").value = "";
  }

  function prepareLoadoutCopy(scope, model, bucket, unresolvedExcluded) {
    if (!$("loadout-prep-brief-controls")) return;
    const format = window.BobbyPrepBrief?.buildLoadoutPrepBrief;
    if (!format) {
      resetLoadoutPrepBrief();
      return;
    }
    try {
      const recordingOrdinals = new Set();
      for (const anchor of model.rows) {
        const round = resolveNativeLoadoutRound(scope, anchor);
        if (!round || !Number.isSafeInteger(round.sourceOrdinal)) throw new TypeError();
        recordingOrdinals.add(round.sourceOrdinal);
      }
      if (recordingOrdinals.size !== model.sources.included) throw new TypeError();
      const patterns = bucket.setups.map(pattern => ({
        observations:pattern.count, recordings:pattern.sourceGroups,
        positions:pattern.places.map(place => ({nativeCallout:place.nativeCallout, count:place.count})),
        proofs:pattern.examples.map(anchor => {
          const evidence = resolveNativeLoadoutPin(scope, anchor);
          if (!evidence) return null;
          const {round, pin} = evidence;
          const {freezeEndTick, scoreEndTick, tickRate, tickClock} = round.source;
          return {recording:round.sourceOrdinal, round:round.round, tick:pin.tick,
            freezeTick:freezeEndTick, scoreEndTick, tickRate, clock:tickClock};
        }).filter(Boolean),
      }));
      // The exact team stays in local scope only. No team name, actor data,
      // native ID, filename or raw source ever enters the copy formatter.
      const output = format({
        scope:{kind:"recorded", mapKey:scope.mapKey, side:scope.side, kit:scope.gear},
        sample:{recordingOrdinals:[...recordingOrdinals], partialRecordings:model.sources.partial,
          unresolvedExcluded},
        coverage:{gearEligible:model.eligible, gearReadable:model.eligible - model.loadoutUnknown,
          gearUnknown:model.loadoutUnknown, kitEligible:bucket.eligible,
          kitSetupVerified:bucket.setupVerified, kitSetupUnknown:bucket.setupUnknown},
        patterns,
      });
      if (output?.hasExactExample !== true || !output.text) {
        resetLoadoutPrepBrief();
        return;
      }
      if (sameLoadoutScope(loadoutPrepBrief?.scope, scope) && loadoutPrepBrief.text === output.text) return;
      resetLoadoutPrepBrief();
      loadoutPrepBrief = {scope, text:output.text, attempt:0};
      $("loadout-prep-brief-controls").hidden = false;
      $("copy-loadout-prep-brief").disabled = false;
    } catch {
      // A missing safe projection must not break the report or offer old copy.
      resetLoadoutPrepBrief();
    }
  }

  async function copyLoadoutPrepBrief(event) {
    const work = loadoutPrepBrief;
    if (!event.isTrusted || !work || !sameLoadoutScope(work.scope, loadoutSetupScope) ||
        work.scope.report !== report || work.scope.generation !== inputGeneration ||
        !$("loadout-setups")?.open) return;
    const attempt = ++work.attempt;
    const status = $("loadout-prep-brief-status");
    const fallback = $("loadout-prep-brief-fallback");
    const field = $("loadout-prep-brief-text");
    fallback.hidden = true;
    field.value = "";
    status.textContent = "";
    try {
      if (typeof navigator.clipboard?.writeText !== "function") throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(work.text);
      if (loadoutPrepBrief !== work || work.attempt !== attempt) return;
      status.textContent = "Loadout brief copied.";
    } catch {
      if (loadoutPrepBrief !== work || work.attempt !== attempt) return;
      status.textContent = "Clipboard unavailable. Copy the text below manually.";
      field.value = work.text;
      fallback.hidden = false;
      if ($("loadout-setups").open) {
        field.focus();
        field.select();
      }
    }
  }

  function renderLoadoutSetups(side, gear) {
    const details = $("loadout-setups");
    const calculate = window.BobbyOpeningLoadout?.openingSetupsByLoadout;
    const team = report.focusTeam, mapKey = report.focusMap;
    if (!details || !calculate || !team || !mapKey || !["CT", "T"].includes(side) ||
        !["full", "strict_eco", "mixed"].includes(gear)) {
      resetLoadoutSetups();
      return;
    }
    // Do not derive the denominator from the already loadout/kill-filtered
    // round picker. Analyze each original recording and its native proof.
    const {batch} = report;
    const model = calculate(batch, {team, mapKey, side});
    const bucket = model.buckets?.[gear];
    if (model.scopeValid !== true || !bucket?.eligible) {
      resetLoadoutSetups();
      return;
    }
    const scope = {report, generation:inputGeneration, team, mapKey, side, gear};
    const keepOpen = details.open && sameLoadoutScope(loadoutSetupScope, scope);
    loadoutSetupScope = scope;
    details.open = keepOpen;
    details.hidden = false;
    $("loadout-setups-summary").textContent = "+5 s setups · " + loadoutLabels[gear];
    const readable = model.eligible - model.loadoutUnknown;
    setLoadoutSetupText("loadout-setups-gear-coverage", "Freeze-end gear: " + readable + " of " +
      model.eligible + " source rounds readable · " + model.loadoutUnknown + " unknown.");
    setLoadoutSetupText("loadout-setups-coverage", loadoutLabels[gear] + ": " + bucket.setupVerified + " of " +
      bucket.eligible + " +5 s setups verified · " + bucket.setupUnknown + " unknown.");

    const leader = bucket.setups[0];
    const positions = leader?.places.map(place => place.count + " " + place.nativeCallout).join(" / ");
    const tied = bucket.leadingState === "tied_examples";
    const uncertain = bucket.unknownSetupCouldTieOrChangeTop === true;
    let finding = "No verified +5 s setup in this loadout.";
    if (tied) finding = "No single leading setup among the verified samples.";
    else if (leader?.count === 1) finding = "One verified example: " + positions + ". Not a tendency.";
    else if (leader && uncertain) finding = "One repeated observed setup: " + positions + " · " + leader.count +
      " of " + bucket.setupVerified + " verified samples.";
    else if (leader) finding = positions + " · observed in " + leader.count + " of " + bucket.setupVerified +
      " verified source rounds" + (bucket.leadingState === "repeated_within_recording" ? " from one recording." : ".");
    setLoadoutSetupText("loadout-setups-finding", finding);

    const exclusions = model.exclusions;
    const omitted = (exclusions.possible_overlap_group || 0) + (exclusions.unverified_alternate_group || 0) +
      (exclusions.verified_alternate_requires_primary || 0);
    const unreadableSource = (exclusions.unverified_recording || 0) + (exclusions.invalid_regulation_prefix || 0);
    const sources = model.sources.included;
    const caveats = [
      sources + " recording" + (sources === 1 ? "" : "s") +
        (model.sources.partial ? " · " + model.sources.partial + " partial." : "."),
      omitted ? omitted + " unresolved overlap or alternate source group" + (omitted === 1 ? " excluded." : "s excluded.") : "",
      unreadableSource ? "Some source data could not be verified and was excluded." : "",
      exclusions.historical_side_unverified ? "Rounds with unclear historical side are excluded." : "",
      uncertain ? "Unknown setups could tie or change the top result." : "",
      "Observed gear and native position labels, not buy intent or holds.",
    ];
    setLoadoutSetupText("loadout-setups-caveat", caveats.filter(Boolean).join(" "));
    prepareLoadoutCopy(scope, model, bucket, omitted);

    const jump = $("loadout-setups-example");
    jump.onclick = null;
    jump.hidden = true;
    delete jump.dataset.momentId;
    const candidates = tied ? bucket.setups.filter(pattern => pattern.count === leader?.count) : leader ? [leader] : [];
    const anchors = candidates.flatMap(pattern => pattern.examples);
    const anchor = anchors.find(example => resolveLoadoutExample(scope, example, report.rounds));
    const evidence = anchor && resolveLoadoutExample(scope, anchor, report.rounds);
    const filtered = !evidence && anchors.some(example => resolveLoadoutExample(scope, example, report.regulationScopeRounds));
    setLoadoutSetupText("loadout-setups-example-note", evidence ? "" : filtered
      ? "The current First kill filter hides the exact example."
      : anchors.length ? "No exact example is available in the current source-round list." : "");
    if (!evidence) return;
    jump.hidden = false;
    jump.dataset.momentId = evidence.pin.id;
    jump.textContent = "See example · R" + evidence.round.round + " · tick " + evidence.pin.tick;
    jump.onclick = event => {
      if (loadoutSetupScope !== scope || scope.report !== report || scope.generation !== inputGeneration || !details.open) return;
      const current = resolveLoadoutExample(scope, anchor, report.rounds);
      const picker = $("regulation-round");
      if (!current || picker.disabled || ![...picker.options].some(option => option.value === current.round.id)) return;
      picker.value = current.round.id;
      if (currentRound !== current.round || focusSide !== side || focusPlayerId) selectRound(current.round);
      jumpFromEvidence(current.round, current.pin, event.currentTarget);
    };
  }

  function updateEconomyNote(round) {
    const note = $("regulation-economy-note");
    if (report.mode !== "regulation" || !round) {
      note.textContent = "";
      return;
    }
    const side = focusSide || round.regulationSide || round.side;
    const tick = round.economy?.sampleTick;
    note.textContent = [side, loadoutLabels[gearLabel(round, side)],
      Number.isInteger(tick) ? "freeze-end tick " + tick : ""].filter(Boolean).join(" · ");
  }

  function listCoverage() {
    const rows = $("regulation-coverage-list");
    rows.replaceChildren();
    const sources = report.batch.captures.filter(capture => capture.mapKey === report.focusMap);
    let partial = 0;
    for (const {report: item} of sources) {
      const coverage = item.roundCoverage;
      const verified = item.rounds.map(round => round.round);
      const gaps = (Array.isArray(coverage?.unverifiedRoundNumbers) ? coverage.unverifiedRoundNumbers : []).filter(number =>
        Number.isInteger(number) && number >= 1 && number <= 24 && !verified.includes(number));
      if (coverage?.complete !== true) partial++;
      const text = item.sourceName + ": " + verified.length + " verified regulation round" +
        (verified.length === 1 ? "" : "s") + (coverage?.complete === true ? " · complete recording" : " · coverage incomplete or unverified") +
        (gaps.length ? " · candidate round numbers not verified: " + gaps.join(", ") : "");
      const line = el("li", "", text);
      const inScope = (report.regulationScopeRounds || report.rounds).some(round =>
        item.rounds.some(source => source.sourceOrdinal === round.sourceOrdinal));
      if (inScope && item.overtimeObserved === true) {
        const note = el("span", "overtime-observed", " · Overtime observed, not included.");
        note.setAttribute("data-overtime-observed", "");
        line.append(note);
      }
      rows.append(line);
    }
    $("regulation-coverage").hidden = !sources.length;
    $("regulation-coverage-summary").textContent = "Round verification" + (partial ? " · " + partial +
      (partial === 1 ? " partial source" : " partial sources") : "");
  }

  function firstKillAnswer(round, historicalSide) {
    return window.BobbyFirstKill?.classifyFirstKill(round, historicalSide) ||
      {kind: "unknown", reason: "kill_coverage_unavailable"};
  }

  function setFirstKillCoverage(entries, available) {
    const control = $("regulation-first-kill-control");
    const output = $("first-kill-coverage");
    const selector = $("regulation-first-kill");
    control.hidden = output.hidden = !available;
    if (!available) {
      selector.value = "";
      selector.disabled = true;
      output.textContent = "";
      return "";
    }
    selector.disabled = !entries.length;
    if (!entries.length) selector.value = "";
    let positive = 0, negative = 0, notObserved = 0, unverified = 0;
    for (const round of entries) {
      const kind = round.firstKillAnswer?.kind;
      if (kind === "for") positive++;
      else if (kind === "against") negative++;
      else if (kind === "not_observed") notObserved++;
      else unverified++;
    }
    const unresolved = notObserved + unverified;
    const numbers = {"": entries.length, for: positive, against: negative, unresolved};
    const labels = {"": "Any", for: "For", against: "Against", unresolved: "Unresolved"};
    for (const option of selector.options) option.textContent = labels[option.value] + " (" + numbers[option.value] + ")";
    output.textContent = entries.length + " source rounds in scope · " + positive + " for · " +
      negative + " against · " + unresolved + " unresolved." +
      (unresolved ? " Unresolved: " + notObserved + " no opposing kill recorded; " + unverified +
        " unverified or opposing kills at the same tick." : "");
    return selector.value;
  }

  function setFirstKillProof(round) {
    const panel = $("regulation-first-kill-proof");
    const output = $("regulation-first-kill-result");
    const jump = $("regulation-first-kill-jump");
    const proof = report.mode === "regulation" && report.focusTeam && round?.firstKillAnswer;
    panel.hidden = !proof;
    output.textContent = "";
    jump.hidden = true;
    jump.onclick = null;
    delete jump.dataset.momentId;
    if (!proof) return;
    const historical = round.firstKillHistoricalSide;
    const scope = historical ? " · historical " + historical : "";
    if (proof.kind === "for" || proof.kind === "against") {
      output.textContent = "First enemy kill: " + (proof.kind === "for" ? "For" : "Against") + " selected team" + scope +
        (proof.eventCount > 1 ? " · multiple same-tick kills; individual order unknown." : ".");
    } else {
      const reason = proof.kind === "not_observed" ? "no opposing kill recorded" :
        proof.reason === "historical_side_unverified" ? "historical side not verified" :
        proof.reason === "opposing_kills_same_tick" ? "opposing kills share one tick" :
        proof.reason === "source_conflict" ? "linked recordings disagree on direction or side" :
        "first opposing kill not verified";
      output.textContent = "Unresolved: " + reason + scope + ".";
    }
    const pin = exactReplayPin(round, proof.momentId, proof.tick);
    if (!pin || proof.kind === "not_observed") return;
    jump.hidden = false;
    jump.dataset.momentId = pin.id;
    jump.textContent = "See first opposing kill · tick " + pin.tick;
    const first = proof.eventCount === 1 && Array.isArray(round.contacts?.firstKill) && round.contacts.firstKill[0];
    const event = first && first.tick === pin.tick ? {...first, uiKind: "kill"} : null;
    jump.onclick = click => jumpFromEvidence(round, pin, click.currentTarget, event);
  }

  function updateRegulationFilterCount() {
    const label = $("regulation-filter-count");
    if (!label) return;
    const count = Number(Boolean($("regulation-economy").value));
    label.textContent = count ? count + " active" : "";
    label.hidden = !count;
  }

  function setRegulationScopeControls(show) {
    const source = $("regulation-round-control");
    if (source) source.hidden = !show;
    $("regulation-side-control").hidden = !show;
    const filters = $("regulation-filters");
    if (filters) {
      filters.open = false;
      filters.hidden = !show;
    }
    if (show) updateRegulationFilterCount();
  }

  function recomputeRegulation() {
    clearEvidenceAnchor();
    const side = $("regulation-side").value;
    const gear = $("regulation-economy").value;
    updateRegulationFilterCount();
    const team = report.focusTeam;
    const selected = currentRound?.id;
    const entries = [];
    const firstKillAvailable = Boolean(report.focusMap && team && window.BobbyFirstKill?.classifyFirstKill);
    for (const group of report.batch.groups.filter(group => group.mapKey === report.focusMap)) {
      const byNumber = new Map();
      const compared = new Map();
      for (const capture of group.captures) for (const round of capture.report.rounds) {
        // Resolve the recorded team's side before applying any side/loadout
        // filters, so a same-name ambiguity cannot be hidden by a filter.
        const teamSides = team ? ["CT", "T"].filter(candidate => teamEvidence(round, candidate)?.team === team) : ["CT", "T"];
        const historical = team && teamSides.length === 1 ? teamSides[0] : null;
        const proof = firstKillAvailable && teamSides.length ? firstKillAnswer(round, historical) : null;
        if (proof) {
          if (!compared.has(round.round)) compared.set(round.round, new Set());
          compared.get(round.round).add([historical || "", proof.kind].join(":"));
        }
        const matches = teamSides.filter(candidate =>
          (!side || candidate === side) && (!gear || gearLabel(round, candidate) === gear));
        if (!matches.length) continue;
        if (!byNumber.has(round.round)) byNumber.set(round.round, {...round,
          regulationSide: matches.includes(round.side) ? round.side : matches[0],
          firstKillHistoricalSide: historical, firstKillAnswer: proof});
      }
      for (const round of byNumber.values()) {
        if ((compared.get(round.round)?.size || 0) > 1) {
          round.firstKillHistoricalSide = null;
          round.firstKillAnswer = {kind: "unknown", reason: "source_conflict"};
        }
        entries.push(round);
      }
    }
    // The first kill filter narrows the browser list only. Keep native
    // recording coverage and OT provenance on the original in-scope rows.
    report.regulationScopeRounds = entries;
    const direction = setFirstKillCoverage(entries, firstKillAvailable);
    const visible = !direction ? entries : entries.filter(round => direction === "unresolved"
      ? !["for", "against"].includes(round.firstKillAnswer?.kind) : round.firstKillAnswer?.kind === direction);
    report.rounds = visible;
    const picker = $("regulation-round");
    picker.replaceChildren();
    for (const round of visible) {
      const option = el("option", "", "R" + round.round + " · " + round.match);
      option.value = round.id;
      picker.append(option);
    }
    picker.disabled = !visible.length;
    renderLoadoutSetups(side, gear);
    listCoverage();
    setFinding();
    if (visible.length) {
      const next = visible.find(round => round.id === selected) || visible[0];
      picker.value = next.id;
      selectRound(next);
    } else {
      currentRound = null;
      resetPrepBrief();
      resetTradeStory();
      resetOpeningComparison();
      $("replay-panel").hidden = $("round-story").hidden = $("round-evidence").hidden = true;
      $("setup-snapshot-details").hidden = true;
      setFirstKillProof(null);
      viewer.replaceChildren();
      $("regulation-economy-note").textContent = !report.focusMap ? "Choose one map to see source rounds."
        : direction && entries.length ? "No rounds match this first-kill direction." : "No verified rounds fit these filters.";
    }
    renderOpeningConversion();
  }

  let openingConversionView = null;

  function suppressDuplicateOpeningLink() {
    const link = $("regulation-first-kill-jump");
    if (link.dataset.conversionOwnsLink) {
      link.hidden = !link.dataset.momentId;
      delete link.dataset.conversionOwnsLink;
    }
    const state = openingConversionView;
    if (state?.anchor && state.report === report && state.display === currentRound &&
        !$("opening-conversion").hidden && $("opening-conversion").open &&
        link.dataset.momentId === state.anchor.opener.momentId) {
      link.hidden = true;
      link.dataset.conversionOwnsLink = "true";
    }
  }

  function resetOpeningConversion() {
    openingConversionView = null;
    const details = $("opening-conversion");
    if ($("opening-conversion-content").contains(evidenceAnchor?.origin)) clearEvidenceAnchor();
    details.open = false;
    details.hidden = true;
    $("opening-conversion-coverage").hidden = true;
    $("opening-conversion-coverage").textContent = "";
    $("opening-conversion-content").replaceChildren();
    suppressDuplicateOpeningLink();
  }

  function openingConversionScope() {
    if (!report?.real || !report.focusTeam || !report.focusMap) return null;
    const side = report.mode === "regulation" ? $("regulation-side").value : "CT";
    return {team:report.focusTeam,mapKey:report.focusMap,side,mode:report.mode};
  }

  function sameConversionScope(a,b) {
    return !!a && !!b && ["team","mapKey","side","mode"].every(k => a[k] === b[k]);
  }

  function visibleConversionRound(result, spec, visible = report.rounds) {
    const source = result?.round;
    if (!source || !Array.isArray(visible)) return null;
    const matches = visible.filter(row => row?.id === source.id && row.sourceOrdinal === source.sourceOrdinal &&
      row.nativeRoundId === source.nativeRoundId && row.mapKey === spec.mapKey && row.source === source.source &&
      row.moments === source.moments && row.contacts === source.contacts &&
      (report.mode !== "regulation" || row.regulationSide === spec.side));
    return matches.length === 1 ? matches[0] : null;
  }

  function renderOpeningConversion() {
    const spec = openingConversionScope();
    const api = window.BobbyOpeningConversion;
    const details = $("opening-conversion"), content = $("opening-conversion-content");
    const keepOpen = details.open && openingConversionView?.report === report &&
      openingConversionView.generation === inputGeneration && sameConversionScope(openingConversionView.spec,spec);
    resetOpeningConversion();
    if (!spec || !["CT","T"].includes(spec.side) || !api) return;
    const {batch} = report;
    const model = api.openingKillConversion(batch,spec);
    if (!model.scopeValid) return;
    const resolved = model.cohorts.filter(cohort => cohort.eligible > 0);
    const note = $("opening-conversion-coverage");
    if (resolved.length !== 1) {
      if (resolved.length > 1) {
        note.textContent = "Opening kill conversion not combined across different lineups or builds.";
        note.hidden = false;
      } else if ((model.sourceExclusions.possibleRecordingOverlap || 0) +
                 (model.sourceExclusions.alternateRecordingsUnresolved || 0)) {
        note.textContent = "Opening kill conversion unavailable for overlapping recordings.";
        note.hidden = false;
      }
      return;
    }
    const cohort = resolved[0];
    const state = {report,batch,spec,generation:inputGeneration,anchor:null,display:null};
    openingConversionView = state;
    const {tally} = cohort;
    $("opening-conversion-summary").textContent = "Opening kill conversion · " + tally.won +
      " of " + cohort.eligible + " won";
    const scopeNote = spec.side + (spec.mode === "pistols" ? " pistols" : " regulation") +
      " · " + tally.lost + " lost after first kill.";
    content.append(el("p", "story-proof", scopeNote));
    const excluded = [];
    if (tally.unverifiedOpener) excluded.push(tally.unverifiedOpener + " unverified opening" + (tally.unverifiedOpener === 1 ? "" : "s"));
    if (tally.noOpenerRecorded) excluded.push(tally.noOpenerRecorded + " with no opposing kill recorded");
    if (tally.ownOpenerUnknownWinner) excluded.push(tally.ownOpenerUnknownWinner + " without a verified result");
    if (model.splitByLineupOrBuild) excluded.push("other lineups or builds");
    if (excluded.length) content.append(el("p","story-proof", "Not counted: " + excluded.join(", ") + "."));
    if (cohort.partialRecordings) content.append(el("p","story-proof","Some recordings have incomplete round coverage."));
    if (Object.keys(model.sourceExclusions).length || model.roundExclusions.unverifiedRoundBuild ||
        model.roundExclusions.historicalRosterUnverified || model.roundExclusions.historicalSideUnverified) {
      content.append(el("p","story-proof","Unverified or overlapping source evidence was excluded."));
    }

    // A useful loss before any win. If known losses don't have an available
    // exact example, don't quietly replace them with a possibly misleading win.
    const candidates = cohort.examples.filter(anchor => anchor.outcome === (tally.lost > 0 ? "lost" : "won"));
    const visibleIds = new Set(report.rounds.map(row => row.id));
    const displayId = anchor => "recording-" + anchor.sourceOrdinal + "-r" + anchor.roundNumber;
    for (const anchor of candidates) {
      if (!visibleIds.has(displayId(anchor))) continue;
      const result = api.resolveConversionExample(batch,spec,anchor);
      const round = visibleConversionRound(result,spec);
      if (!round) continue;
      state.anchor = anchor;
      state.display = round;
      const title = (anchor.outcome === "lost" ? "Loss" : "Win") + " · R" + anchor.roundNumber +
        (report.multi ? " · recording " + anchor.sourceOrdinal : "");
      content.append(el("p", "story-proof", title));
      const actions = el("div", "trade-story-actions");
      for (const [key,label] of [["opener","First kill"],["result","Round result"]]) {
        const button = el("button","event-link story-action",label);
        button.type = "button";
        button.dataset.conversionEndpoint = key;
        button.dataset.momentId = anchor[key].momentId;
        button.addEventListener("click", event => {
          const origin = event.currentTarget;
          if (openingConversionView !== state || report !== state.report || report.batch !== batch ||
              inputGeneration !== state.generation || !sameConversionScope(spec,openingConversionScope()) ||
              !details.open || !evidenceTargetVisible(origin) || !actions.contains(origin)) return;
          const current = api.resolveConversionExample(batch,spec,anchor);
          const active = visibleConversionRound(current,spec);
          if (!active || active !== state.display) return;
          const exact = exactReplayPin(active,anchor[key].momentId,anchor[key].tick);
          if (!exact || exact !== current[key]) return;
          if (report.mode === "regulation") {
            const picker = $("regulation-round");
            if (picker.disabled || ![...picker.options].some(item => item.value === active.id)) return;
            picker.value = active.id;
          } else if (![...roundList.querySelectorAll("button")].some(item => item.dataset.roundId === active.id)) return;
          if (currentRound !== active || focusSide !== spec.side) selectRound(active);
          const first = key === "opener" && active.contacts.firstKill[0];
          jumpFromEvidence(active,exact,origin,first ? {...first,uiKind:"kill"} : null);
        });
        actions.append(button);
      }
      content.append(actions);
      break;
    }
    if (!state.anchor) {
      const inScope = new Set((report.regulationScopeRounds || []).map(row => row.id));
      const filtered = candidates.some(anchor => !visibleIds.has(displayId(anchor)) && inScope.has(displayId(anchor)) &&
        visibleConversionRound(api.resolveConversionExample(batch,spec,anchor),spec,report.regulationScopeRounds));
      content.append(el("p","story-proof",filtered ? "The current round filters hide the exact example." :
        "No exact " + (tally.lost > 0 ? "loss" : "win") + " example available."));
    }
    details.hidden = false;
    details.open = keepOpen;
    suppressDuplicateOpeningLink();
  }

  function reportTeamNames() {
    return report?.batch?.mapOptions.find(map => map.key === report.focusMap)?.teamNames || [];
  }

  function renderReportTeams() {
    const teamPicker = $("batch-team");
    const names = reportTeamNames();
    teamPicker.replaceChildren();
    const placeholder = el("option", "", !report.focusMap ? "Choose a map first" :
      report.mode === "regulation" ? "All recorded teams" : report.multi ? "Choose team…" : "Round-by-round view");
    placeholder.value = "";
    teamPicker.append(placeholder);
    for (const name of names) {
      const option = el("option", "", name);
      option.value = name;
      teamPicker.append(option);
    }
    teamPicker.value = "";
    teamPicker.disabled = !names.length;
  }

  function chooseReportMap(key) {
    if (!report?.real || (!report.multi && !key)) return;
    report.focusMap = report.batch.mapOptions.some(map => map.key === key) ? key : "";
    $("regulation-first-kill").value = "";
    renderReportTeams();
    chooseReportTeam("");
  }

  function chooseReportTeam(team) {
    if (!report?.real) return;
    if (team && !reportTeamNames().includes(team)) team = "";
    if (report.focusTeam !== team) $("regulation-first-kill").value = "";
    report.focusTeam = team;
    if (report.mode === "regulation") {
      recomputeRegulation();
      return;
    }
    report.teamCohort = team && report.focusMap
      ? window.BobbyLibrary.cohort(report.batch, team, report.includedOverlapGroups, report.focusMap) : null;
    report.rounds = report.teamCohort?.rounds || (report.multi ? [] : report.defaultRounds);
    refreshRoundList();
    if (report.teamCohort) say("CT report for " + team + " on " +
      window.BobbyLibrary.mapMeta(report.focusMap).label + ". " + report.teamCohort.eligible + " eligible rounds.");
  }

  function verifiedOvertime(payload, rounds, regulation) {
    if (!regulation || rounds.length !== 24 || rounds.some((round, i) => round.round !== i + 1)) return false;
    const coverage = payload.recording?.roundCoverage;
    const flag = payload.recording?.coverage?.overtimeCoverage;
    const evidence = flag?.evidence;
    const end = rounds.at(-1)?.source;
    return coverage?.complete === true && coverage.stopReason === "regulation_round_cap" &&
      flag?.state === "observed" && flag.reason === "native_overtime_freeze_observed" &&
      evidence?.event === "round_freeze_end" && evidence.tickClock === "demo" &&
      evidence.nativeProperty === "CCSGameRulesProxy.CCSGameRules.m_nOvertimePlaying" &&
      Number.isInteger(evidence.nativeValue) && evidence.nativeValue > 0 &&
      evidence.completedBeforeFreeze === 24 &&
      [evidence.regulationScoreEndTick, evidence.roundStartTick, evidence.freezeEndTick].every(Number.isSafeInteger) &&
      evidence.regulationScoreEndTick >= 0 && evidence.regulationScoreEndTick === end?.scoreEndTick &&
      evidence.regulationScoreEndTick === end?.roundEndTick && evidence.regulationScoreEndTick < evidence.roundStartTick &&
      evidence.roundStartTick < evidence.freezeEndTick;
  }

  function verifiedReport(payload, file, index, requestedMode = "pistols") {
    const mode = payload?.mode || "pistols";
    if (mode !== requestedMode) throw new Error("The local parser did not return the requested report scope.");
    const regulation = mode === "regulation";
    const claims = [payload?.mapKey, payload?.recording?.mapKey, payload?.map, payload?.recording?.map].filter(Boolean);
    const map = window.BobbyLibrary.mapMeta(claims[0]);
    if (!payload || !map || claims.some(value => window.BobbyLibrary.mapMeta(value)?.key !== map.key) ||
        !Array.isArray(payload.rounds) ||
        payload.rounds.length < 1 || payload.rounds.length > (regulation ? 24 : 2)) {
      throw new Error("Local parser did not return consistent pistol evidence for a supported map.");
    }
    // Preserve only the native identifiers this optional analysis needs.
    // Never construct a native ID from a file name, ordinal, or UI ID.
    const sha = typeof payload.demoSha256 === "string" && /^[a-f0-9]{64}$/.test(payload.demoSha256) &&
      payload.demoSha256 === payload.recording?.sha256 && payload.mapKey === map.key &&
      payload.recording?.mapKey === map.key ? payload.demoSha256 : null;
    const patchVersion = typeof payload.recording?.patchVersion === "string" &&
      /^[0-9]{4,9}$/.test(payload.recording.patchVersion) ? payload.recording.patchVersion : null;
    const recording = sha ? Object.freeze({sha256:sha, mapKey:map.key, patchVersion}) : null;
    const seen = new Set();
    const rounds = payload.rounds.map(round => {
      if (!round || !Number.isInteger(round.round) || round.round < 1 || round.round > 24 || seen.has(round.round) ||
          (!regulation && (![1, 13].includes(round.round) || !Array.isArray(round.moments) || !round.moments.length))) {
        throw new Error("Local parser did not return valid round evidence for this scope.");
      }
      const source = round.source || payload.source;
      const roundClaims = [round.mapKey, round.map, source?.mapKey, source?.mapName].filter(Boolean);
      if (roundClaims.some(value => window.BobbyLibrary.mapMeta(value)?.key !== map.key)) {
        throw new Error("The parser’s round map disagrees with the recording map.");
      }
      if (source?.regulationHalf && source.regulationHalf !== (round.round > 12 ? 2 : 1)) {
        throw new Error("The parser’s half label disagrees with the regulation round number.");
      }
      seen.add(round.round);
      const nativeRoundId = sha && round.id === sha + ":r" + round.round && source && round.source === source &&
        source.demoSha256 === sha && source.mapName === map.key && source.roundNumber === round.round ? round.id : null;
      return {...round, id: "recording-" + index + "-r" + round.round, nativeRoundId,
        moments: Array.isArray(round.moments) ? round.moments : [],
        match: file.name, sourceOrdinal: index, evidenceKind: "recorded", source, mapKey: map.key, map: map.label};
    }).sort((a, b) => a.round - b.round);
    return {
      team: typeof payload.team === "string" ? payload.team : "",
      real: true, mode, map: map.label, mapKey: map.key, sourceName: file.name,
      roundCoverage: regulation ? payload.recording?.roundCoverage : null,
      recording,
      overtimeObserved: verifiedOvertime(payload, rounds, regulation),
      demoSha256: payload.demoSha256 || payload.recording?.sha256,
      strongMatchKey: payload.recording?.strongMatchKey || payload.strongMatchKey,
      missingHalves: Array.isArray(payload.recording?.missingHalves) ? payload.recording.missingHalves : [],
      rounds,
    };
  }

  function showBatchProgress(jobs, total, nextName) {
    $("batch-results").hidden = false;
    $("batch-status").textContent = nextName
      ? "Parsing locally · " + (jobs.length + 1) + " of " + total : "Recording import results";
    const list = $("batch-source-list");
    list.replaceChildren();
    const batch = window.BobbyLibrary.assemble(jobs);
    batch.sources.forEach((source, i) => {
      const line = el("li");
      line.append(el("strong", "", source.name));
      const file = jobs[i].report;
      let detail = source.state === "error" ? "Could not parse: " + source.error
        : source.state === "exact copy" ? "Exact copy of " + source.sameAs + "; counted once."
        : source.state === "verified same match" ? "Verified match also recorded by " + source.sameAs + "; same round counted once."
        : file.mode === "regulation" ? "Parsed · " + file.rounds.length + " verified regulation rounds · " + file.map
        : "Parsed · " + file.rounds.map(round => "R" + round.round).join(", ") + " · " + file.map;
      if (source.overlap) detail += " · Possible match overlap, kept separate.";
      if (file && source.state !== "exact copy" && window.BobbyLibrary.mapMeta(file.mapKey)?.candidatePatch) {
        detail += " · " + (window.BobbyLibrary.projectionFor(file.rounds[0]) === "candidate"
          ? "Candidate coordinate grid" : "No verified grid for the recorded patch") + ".";
      }
      if (source.unverifiedBytes) detail += " · Byte identity unverified.";
      if (source.state !== "error" && source.state !== "exact copy") {
        for (const half of file.missingHalves) {
          detail += " · Half " + half.half + " unavailable" + (half.reason ? ": " + half.reason : ".");
        }
      }
      line.append(document.createTextNode(" · " + detail));
      const group = !nextName && batch.groups.find(candidate =>
        candidate.requiresReview && candidate.captures[0].source === source);
      if (group) {
        const label = el("label", "batch-review");
        const checkbox = el("input", "");
        checkbox.type = "checkbox";
        checkbox.dataset.sourceGroup = group.id;
        checkbox.setAttribute("aria-label", "Count " + source.name + " as a separate source");
        checkbox.addEventListener("change", () => {
          if (!report?.real) return;
          if (checkbox.checked) report.includedOverlapGroups.add(group.id);
          else report.includedOverlapGroups.delete(group.id);
          if (report.focusTeam) chooseReportTeam(report.focusTeam);
        });
        label.append(checkbox, document.createTextNode("Count as separate source"));
        line.append(label);
      }
      list.append(line);
    });
    if (nextName) list.append(el("li", "", "Parsing " + nextName + "…"));
    return batch;
  }

  async function parseRecording(file, request, index, scope) {
    const response = await fetch("/api/scout", {
      method: "POST", redirect: "error", credentials: "omit", signal: request.signal,
      headers: {"Content-Type": "application/octet-stream", "X-Bobby-Demo-Name": encodeURIComponent(file.name),
        ...(scope === "regulation" ? {"X-Bobby-Scout-Mode": scope} : {})},
      body: file,
    });
    let payload;
    try { payload = await response.json(); } catch {
      throw new Error("The local parser returned an unreadable response.");
    }
    if (!response.ok) {
      throw new Error(typeof payload?.error === "string" ? payload.error : "Local parsing failed.");
    }
    return verifiedReport(payload, file, index, scope);
  }

  async function parseRememberedRecording(file, request, index, scope) {
    const payload = await window.BobbyLibrary.rememberedRequest("scout", {signal: request.signal, id: file.id, mode: scope});
    return verifiedReport(payload, file, index, scope);
  }

  async function scout() {
    if (mode === "sample") {
      if (window.BOBBY_SAMPLE?.rounds?.length) presentScout(window.BOBBY_SAMPLE);
      return;
    }
    if (!usingRecordings() || !liveApi || !inventoryReady || importRequest || rememberedControl || batchIssue()) return;
    const native = mode === "remembered";
    if (native && (!rememberedAuthorized || rememberedNeedsRefresh)) return;
    const files = [...selectedFiles];
    const scope = !$("scout-mode-control").hidden && scoutMode.value === "regulation" ? "regulation" : "pistols";
    const generation = inputGeneration;
    const request = new AbortController();
    importRequest = request;
    syncRememberedPanel();
    showError();
    closeReport();
    scoutButton.disabled = true;
    scoutButton.setAttribute("aria-busy", "true");
    scoutMode.disabled = true;
    $("library-note").textContent = "Parsing recordings locally, one at a time. Large recordings can take a moment.";
    say("Local demo parsing started.");
    try {
      const jobs = [];
      const verifiedUploads = new Map();
      for (const [index, file] of files.entries()) {
        if (generation !== inputGeneration || request.signal.aborted) return;
        if (native && !rememberedAuthorized) {
          jobs.push({name: file.name, error: "Reopen Bobby from the launcher to parse this recording."});
          continue;
        }
        const issue = fileIssue(file);
        if (issue) {
          jobs.push({name: file.name, error: issue});
          continue;
        }
        showBatchProgress(jobs, files.length, file.name);
        const rawDigest = native ? null : window.BobbyLibrary.cachedSha256(file);
        try {
          const known = rawDigest && verifiedUploads.get(rawDigest);
          const recording = known || await (native ? parseRememberedRecording(file, request, index + 1, scope)
            : parseRecording(file, request, index + 1, scope));
          if (generation !== inputGeneration || request.signal.aborted) return;
          if (rawDigest && recording.demoSha256) verifiedUploads.set(rawDigest, recording);
          jobs.push({name: file.name, report: recording});
        } catch (error) {
          if (generation !== inputGeneration || request.signal.aborted) return;
          if (native && error?.status === 409) {
            rememberedNeedsRefresh = true;
            folderChecked.delete(file.id);
            refreshFolderChecks();
          }
          if (native && (error?.status === 403 || error?.status === 404)) {
            rememberedAuthorized = false;
            rememberedError("This launcher session expired. Reopen Bobby or use the manual file picker.");
          }
          jobs.push({name: file.name, error: error?.message || "Could not reach the local demo parser."});
        }
      }
      const batch = showBatchProgress(jobs, files.length);
      if (!batch.captures.length) {
        throw new Error(files.length === 1 ? (jobs[0]?.error || "No recording could be parsed.")
          : "No recording could be parsed. See the file-by-file results.");
      }
      const first = batch.captures[0].report;
      const multi = files.length > 1;
      presentScout({...first, multi, batch, includedOverlapGroups: new Set(),
        defaultRounds: first.rounds, rounds: multi ? [] : first.rounds});
    } catch (error) {
      if (generation !== inputGeneration || request.signal.aborted) return;
      closeReport();
      showError(error?.message || "Could not reach the local demo parser.");
      say("Could not study this recording.");
    } finally {
      if (importRequest === request) {
        importRequest = null;
        scoutButton.removeAttribute("aria-busy");
        scoutMode.disabled = false;
        syncRememberedPanel();
        updateInventoryNote();
      }
    }
  }

  scoutMode.addEventListener("change", () => {
    // Scope changes cancel a parse, not a foreground file/folder inventory.
    // Otherwise a local hash completing after a mode change is discarded.
    cancelImport();
    closeReport();
    showError();
    $("batch-results").hidden = true;
    updateInventoryNote();
  });
  $("round-evidence").addEventListener("toggle", event => {
    const panel = event.currentTarget;
    if (panel.open) return;
    for (const finding of panel.querySelectorAll("details[open]")) finding.open = false;
  });
  replayBack?.addEventListener("click", backToEvidence);
  replayStacked.addEventListener("change", event => {
    if (!event.matches && evidenceAnchor) {
      const focused = document.activeElement === replayBack;
      clearEvidenceAnchor();
      if (focused) $("replay-heading").focus({preventScroll: true});
    }
  });
  $("copy-prep-brief").addEventListener("click", copyPrepBrief);
  $("copy-loadout-prep-brief")?.addEventListener("click", copyLoadoutPrepBrief);
  $("opening-conversion").addEventListener("toggle", () => {
    const details = $("opening-conversion");
    if (!details.open && $("opening-conversion-content").contains(evidenceAnchor?.origin)) clearEvidenceAnchor();
    suppressDuplicateOpeningLink();
  });
  $("batch-map").addEventListener("change", event => chooseReportMap(event.target.value));
  $("batch-team").addEventListener("change", event => chooseReportTeam(event.target.value));
  for (const id of ["regulation-side", "regulation-economy", "regulation-first-kill"]) {
    $(id).addEventListener("change", () => { if (report?.mode === "regulation") recomputeRegulation(); });
  }
  $("regulation-round").addEventListener("change", event => {
    const round = report?.mode === "regulation" && report.rounds.find(item => item.id === event.target.value);
    if (round) selectRound(round);
  });
  $("route-team").addEventListener("change", (event) => {
    if (!currentRound || !report?.real) return;
    clearEvidenceAnchor();
    focusSide = event.target.value || null;
    $("round-evidence").open = false;
    $("utility-panel").open = false;
    for (const details of $("contact-evidence").querySelectorAll("details")) details.open = false;
    setPlayers(currentRound);
    setFinding();
    setRoundStory(currentRound);
    refreshPrepBrief();
    updateEconomyNote(currentRound);
    setUtility(currentRound);
    setRouteSegments(currentRound);
    renderViewer(currentRound, replayMomentId);
  });
  $("route-player").addEventListener("change", (event) => {
    if (!currentRound || !report?.real) return;
    clearEvidenceAnchor();
    focusPlayerId = event.target.value || null;
    setTenSecondSetup(currentRound, focusSide || currentRound.side);
    setOpeningHit();
    setFlashWindow();
    setRouteSegments(currentRound);
    renderViewer(currentRound, replayMomentId);
  });
  sampleButton.addEventListener("click", chooseSample);
  $("library-edit").addEventListener("click", event => {
    setLibraryDisclosure(event.currentTarget.getAttribute("aria-expanded") !== "true");
  });
  fileInput.addEventListener("change", inventory);
  $("remembered-pick").addEventListener("click", () => requestRemembered("pick"));
  $("remembered-use").addEventListener("click", () => {
    if (!rememberedControl && !importRequest) openRememberedInventory();
  });
  $("remembered-refresh").addEventListener("click", () => requestRemembered("inventory"));
  $("remembered-disconnect").addEventListener("click", () => requestRemembered("disconnect"));
  folderInput.addEventListener("change", chooseNativeFolder);
  $("folder-inventory").addEventListener("focusin", event => keepInventoryFocusVisible(event.target));
  $("folder-picker-button").addEventListener("click", chooseFolderHandle);
  $("folder-clear").addEventListener("click", () => changeFolderSelection(() => folderChecked.clear()));
  folderSearch.addEventListener("input", () => {
    folderVisibleLimit = folderPageSize;
    renderFolderEntries();
    refreshFolderChecks();
  });
  $("folder-more").addEventListener("click", () => {
    folderVisibleLimit += folderPageSize;
    renderFolderEntries();
    refreshFolderChecks();
  });
  if (!("webkitdirectory" in folderInput)) {
    $("folder-picker-label").hidden = true;
    $("folder-picker-button").hidden = typeof window.showDirectoryPicker !== "function";
  }
  scoutButton.addEventListener("click", scout);
  detectLocalParser();
})();
