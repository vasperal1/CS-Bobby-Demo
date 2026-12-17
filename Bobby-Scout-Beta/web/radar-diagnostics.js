/* Private, display-only radar diagnostics. No extra requests or paths. */
(function(root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.BobbyRadarDiagnostics = make();
})(globalThis, function() {
  "use strict";
  // Match the one exact server release. Older health IDs do not confirm a
  // desktop package, even if the parser remains compatible for local imports.
  const EDITION = "replay-review-maps-a5";
  const OPEN = "Extract the entire Bobby Scout ZIP and open Start Bobby Scout.exe from that new folder.";
  const MAPS = {
    de_dust2:{label:"Dust II", fallback:"14199"}, de_anubis:{label:"Anubis", fallback:"14191"},
    de_mirage:{label:"Mirage"}, de_ancient:{label:"Ancient"}, de_cache:{label:"Cache"},
  };

  function isDesktop(api) {
    return api?.ok === true && api.api === "bobby-scout" && api.desktopPackage?.edition === EDITION;
  }

  function session(api, location) {
    if (location?.protocol === "file:") return {
      code:"offline-html",
      text:"Offline sample only. To open real demos and minimaps, close this HTML preview. " + OPEN,
    };
    if (!api) return {code:"not-connected", text:"Local desktop package not connected. " + OPEN};
    if (!isDesktop(api)) return {
      code:"edition-unconfirmed",
      text:"Local parser connected, but this tab could not verify the desktop edition. " + OPEN,
    };
    return {
      code:"edition-confirmed",
      text:"Local desktop package: Replay Review Preview (maps-a5).",
    };
  }

  function buildString(value) {
    if (typeof value === "string" && /^[1-9][0-9]{0,8}$/.test(value)) return value;
    if (Number.isSafeInteger(value) && value > 0 && value <= 999999999) return String(value);
    return null;
  }

  function replay({api, round, canAlign, phase, positionPhase, artMode, reviewedBuilds}) {
    if (round?.evidenceKind !== "recorded" || !Object.hasOwn(MAPS, round.mapKey)) return null;
    const map = MAPS[round.mapKey], build = buildString(round.source?.patchVersion);
    const reviewed = Array.isArray(reviewedBuilds) ? [...new Set(reviewedBuilds.map(buildString).filter(Boolean))] :
      map.fallback ? [map.fallback] : [];
    const prefix = map.label + " · recording build " + (build || "unknown") + ".";
    const state = api?.desktopPackage?.radarAssets?.[round.mapKey];
    let artwork;
    if (phase === "shown") artwork = ["art-shown",artMode === "reference-only"
      ? "Background: authored illustration shown for reference." : "Background: authored minimap shown."];
    else if (!isDesktop(api)) artwork = ["edition-unconfirmed",
      "Background: desktop edition not verified in this tab. " + OPEN];
    else if (state === "missing") artwork = ["art-missing",
      "Background: the installed map image is missing. " + OPEN];
    else if (state === "invalid") artwork = ["art-invalid",
      "Background: the installed map image failed its package check. " + OPEN];
    else if (phase === "failed") artwork = ["art-load-failed",
      "Background: the browser could not load the local map image. Reopen Bobby from Start Bobby Scout.exe."];
    else if (phase === "loading") artwork = ["art-loading","Background: loading bundled map image…"];
    else if (phase === "ineligible") artwork = ["art-unavailable","Background: no authored image is showing."];
    else if (state === "ready") artwork = ["art-pending","Background: bundled map image available; not displayed yet."];
    else artwork = ["asset-unconfirmed","Background: this session did not verify the installed image."];

    let dots;
    if (!build) dots = ["build-unknown","Dots: replay build unavailable; alignment not verified."];
    else if (reviewed.length && !reviewed.includes(build)) dots = ["build-unverified",
      "Dots: alignment not checked for this build (reviewed: " + reviewed.join(", ") + ")."];
    else if (round.source?.mapName !== round.mapKey || !canAlign) dots = ["alignment-unverified",
      reviewed.includes(build)
        ? "Dots: build matches, but this replay’s alignment metadata is not verified."
        : "Dots: alignment metadata is not verified for this replay."];
    else if (positionPhase === "unavailable") dots = ["positions-unavailable",
      "Dots: alignment checked; no usable selected positions at this tick."];
    else if (positionPhase === "outside") dots = ["positions-outside",
      "Dots: no selected positions inside the checked map area at this tick."];
    else if (positionPhase === "present") dots = ["positions-present",
      "Dots: alignment checked; recorded positions shown."];
    else dots = ["alignment-checked","Dots: build and alignment metadata checked."];

    return {artCode:artwork[0], dotCode:dots[0], text:[prefix,artwork[1],dots[1]].join(" ")};
  }

  return Object.freeze({session,replay});
});
