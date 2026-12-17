(function () {
  "use strict";

  // The synthetic board and recording-specific projections use different bases.
  // Real snapshots use the parser's documented north-up grid, never fake sites.
  const NS = "http://www.w3.org/2000/svg";
  const DX = 22, DY = 22, WIDTH = 596, HEIGHT = 298;
  const BASE_FRAME = {x:DX,y:DY,width:WIDTH,height:HEIGHT,viewBox:"0 0 640 342"};
  const RADAR_FRAME = {x:DX,y:DY,width:WIDTH,height:WIDTH,viewBox:"0 0 640 640"};
  const style = `
.bobby-viewer { color:#edf3fb; min-width:0; }
.bobby-viewer__header,.bobby-viewer__foot {
  display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:.5rem;
}
.bobby-viewer__header { margin-bottom:.6rem; }
.bobby-viewer__kicker { color:#93afc8; font-size:.69rem; letter-spacing:.13em;
  text-transform:uppercase; font-weight:750; display:block; margin-bottom:.15rem; }
.bobby-viewer__title { font-size:1rem; font-weight:700; }
.bobby-viewer__clock { display:flex; flex-wrap:wrap; align-items:center; gap:.4rem;
  font-size:.74rem; font-variant-numeric:tabular-nums; }
.bobby-viewer__clock span { padding:.23rem .48rem; border-radius:.32rem;
  border:1px solid #33495c; background:#132131; color:#d1e5f8; white-space:nowrap; }
.bobby-viewer__schematic { display:block; width:100%; height:auto; max-height:420px;
  border:1px solid #2f4255; border-radius:.6rem; box-sizing:border-box; background:#0c1622; }
.bobby-viewer__rail { margin-top:.65rem; display:block; color:#a4bbd0; font-size:.74rem; }
.bobby-viewer__rail input { display:block; width:100%; margin:0; min-height:2.75rem;
  accent-color:#65e5be; cursor:pointer; }
.bobby-viewer__rail input:focus-visible { outline:2px solid #65e5be; outline-offset:3px; }
.bobby-viewer__foot { color:#a4bbd0; margin-top:.65rem; font-size:.72rem; }
.bobby-viewer__presence { color:#9cdefd; }
`;

  function html(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function svg(tag, props, parent, label) {
    const element = document.createElementNS(NS, tag);
    Object.entries(props).forEach(([key, value]) => element.setAttribute(key, value));
    if (label != null) element.textContent = label;
    if (parent) parent.append(element);
    return element;
  }

  function mapX(x, f=BASE_FRAME) { return f.x + x * f.width / 100; }
  function mapY(y, f=BASE_FRAME) { return f.y + y * f.height / 100; }

  function zone(canvas, label, x, y, w, h) {
    svg("rect", {
      x: mapX(x), y: mapY(y), width: w * WIDTH / 100, height: h * HEIGHT / 100,
      rx: 10, fill: "#182a3b", stroke: "#466078", "stroke-width": 1.15,
    }, canvas);
    svg("text", {
      x: mapX(x + 2), y: mapY(y + 6),
      fill: "#adcade", "font-size": 13, "font-weight": 750, "letter-spacing": 1.5,
    }, canvas, label);
  }

  function marker(canvas, player, focusPlayerId, real, frame) {
    const x = mapX(player.x,frame), y = mapY(player.y,frame);
    const anchor = player.x > 68 ? "end" : "start";
    const g = svg("g", {
      "data-bobby-player-id": player.id, "data-bobby-side": player.side,
      opacity: focusPlayerId && focusPlayerId !== player.id ? 0.42 : 1,
    }, canvas);
    const name = (typeof player.label === "string" && player.label.trim().slice(0, 22)) || player.side;
    const place = real && typeof player.nativeCallout === "string" && player.nativeCallout.trim()
      ? " · " + player.nativeCallout : "";
    const color = player.side === "T" ? {fill: "#fbbd70", outline: "#ffdaa8"} : {fill: "#72deff", outline: "#c7f2ff"};
    svg("title", {}, g, name + " (" + player.side + ")" + place);
    svg("circle", {cx: x, cy: y, r: 14, fill: color.fill, opacity: 0.17}, g);
    svg("circle", {
      cx: x, cy: y, r: 7, fill: color.fill, stroke: color.outline,
      "stroke-width": focusPlayerId === player.id ? 3 : 1.5,
    }, g);
    svg("text", {
      x: x + (anchor === "end" ? -13 : 13), y: y + 4, "text-anchor": anchor,
      "font-size": 12, "font-weight": 750, fill: "#f2f9ff", stroke: "#0c1622",
      "stroke-width": 3, "stroke-linejoin": "round", "paint-order": "stroke",
    }, g, name);
  }

  function validCoordinate(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
  }

  function plotPoint(point, profile) {
    return point && (profile !== "candidate" || point.projectionStatus === "candidate_projected")
      && validCoordinate(point.x) && validCoordinate(point.y);
  }

  function observedPlayers(moment, real, focusSide, profile) {
    const records = moment && Array.isArray(moment.players) ? moment.players : [];
    const idCounts = new Map();
    records.forEach(p => {
      if (p && typeof p.id === "string") idCounts.set(p.id, (idCounts.get(p.id) || 0) + 1);
    });
    const sides = real ? (focusSide ? [focusSide] : ["CT", "T"]) : ["CT"];
    return records.filter(p => p && sides.includes(p.side) && typeof p.id === "string"
      && p.id.trim() && idCounts.get(p.id) === 1 && plotPoint(p, profile));
  }

  function contactPoint(contact, tick, role, profile) {
    if (!contact || contact.tick !== tick) return null;
    const point = role === "effect" ? contact.effect : contact[role + "Position"];
    if (!plotPoint(point, profile)) return null;
    if (role === "effect") return point.tick === tick ? point : null;
    return point.positionSampleTick === tick && point.positionSource === "parse_ticks_exact" ? point : null;
  }

  function drawContact(canvas, contact, tick, profile, frame) {
    if (!contact || contact.tick !== tick) return 0;
    let count = 0;
    const fatal = contact.uiKind === "kill" || contact.uiKind === "finalKill";
    for (const role of ["attacker", "victim"]) {
      const point = contactPoint(contact, tick, role, profile);
      if (!point) continue;
      const x = mapX(point.x,frame), y = mapY(point.y,frame);
      const g = svg("g", {"data-contact-marker": role, "data-contact-tick": tick}, canvas);
      svg("title", {}, g, "Exact " + (fatal && role === "victim" ? "death" : role) + " position · tick " + tick);
      const color = role === "attacker" ? "#f5d67d" : "#fca8ae";
      svg("circle", {cx: x, cy: y, r: 13, fill: "none", stroke: color, "stroke-width": 2.5}, g);
      if (fatal && role === "victim") {
        svg("path", {d: "M" + (x - 5) + "," + (y - 5) + " L" + (x + 5) + "," + (y + 5) +
          " M" + (x - 5) + "," + (y + 5) + " L" + (x + 5) + "," + (y - 5),
        stroke: color, "stroke-width": 2.5}, g);
      }
      count++;
    }
    const effect = contactPoint(contact, tick, "effect", profile);
    if (effect) {
      const g = svg("g", {"data-contact-marker": "effect", "data-contact-tick": tick}, canvas);
      svg("title", {}, g, "Recorded effect position · tick " + tick);
      svg("circle", {cx: mapX(effect.x,frame), cy: mapY(effect.y,frame), r: 18, fill: "none",
        stroke: "#f5d67d", "stroke-width": 2, "stroke-dasharray": "3 3"}, g);
      count++;
    }
    return count;
  }

  function draw(canvas, players, {real, side, focusPlayerId, route, label, canPlot, contact, tick, profile, radar, frame}) {
    const sideLabel = side ? side + " " : "";
    const status = players.length === 1 ? "1 supplied " + sideLabel + "position."
      : players.length ? players.length + " supplied " + sideLabel + "positions." : "No " + sideLabel + "positions supplied.";
    canvas.setAttribute("aria-label", (real ? label + (radar ? (canPlot ? " authored north-up radar. " : " authored map reference; replay alignment unverified. ") :
      (canPlot ? (profile === "candidate" ? " candidate coordinate grid. " : " north-up coordinate grid. ") : " spatial alignment unavailable. "))
      : "Dust II schematic showing A, Mid and B. ") + status);
    canvas.replaceChildren();
    svg("rect", {x:0,y:0,width:640,height:frame.height+44,fill:"#0c1622"}, canvas);
    if (radar) svg("image", {href:radar.objectUrl,x:frame.x,y:frame.y,width:frame.width,height:frame.height,
      preserveAspectRatio:"xMidYMid meet","pointer-events":"none","data-bobby-local-radar":""}, canvas);
    else for (let i = 0; i <= 10; ++i) {
      svg("path", {
        d: `M${mapX(i * 10)},${DY} V${DY + HEIGHT} M${DX},${mapY(i * 10)} H${DX + WIDTH}`,
        stroke: "#1a2a3a", "stroke-width": 0.65,
      }, canvas);
    }
    if (real && (canPlot || radar)) {
      svg("text", {x: 39, y: 48, fill: "#adcade", "font-size": 12, "font-weight": 750}, canvas, "N ↑");
      for (let i = 0; i < route.length; i++) {
        const p = route[i];
        if (!p) continue;
        const prev = route[i - 1];
        const x = mapX(p.x,frame), y = mapY(p.y,frame);
        if (prev) svg("path", {
          d: "M" + mapX(prev.x,frame) + "," + mapY(prev.y,frame) + " L" + x + "," + y,
          stroke: "#f5d67d", "stroke-width": 2, "stroke-dasharray": "4 5", opacity: .77, fill: "none",
        }, canvas);
        svg("circle", {cx: x, cy: y, r: 3.5, fill: "#f5d67d"}, canvas);
      }
    } else if (!real) {
      svg("path", {
      d: "M165,96 L165,140 L320,151 L367,223 L467,96 M320,151 L467,96 L520,171 L367,223",
      fill: "none", stroke: "#22394e", "stroke-width": 24, "stroke-linecap": "round",
      "stroke-linejoin": "round",
      }, canvas);
      zone(canvas, "B SITE", 12, 11, 24, 25);
      zone(canvas, "A SITE", 62, 11, 26, 26);
      zone(canvas, "MID", 40, 37, 20, 22);
      zone(canvas, "LONG A", 75, 42, 22, 20);
      zone(canvas, "CT SPAWN", 43, 63, 27, 21);
    }
    players.forEach(p => marker(canvas, p, focusPlayerId, real, frame));
    const exactMarkers = canPlot && real ? drawContact(canvas, contact, tick, profile, frame) : 0;
    if (!players.length && !exactMarkers && !(radar && !canPlot)) {
      const offset=(frame.height-HEIGHT)/2;
      svg("rect", {
        x: 158, y: 121+offset, width: 324, height: 93, rx: 12, fill: "#101c2b",
        "fill-opacity": .97, stroke: "#526581", "stroke-dasharray": "4 3",
      }, canvas);
      svg("text", {
        x: 320, y: 158+offset, "text-anchor": "middle", fill: "#edf3fb",
        "font-size": 17, "font-weight": 750,
      }, canvas, canPlot ? "No " + sideLabel + "positions available" : "Spatial alignment unavailable");
      svg("text", {
        x: 320, y: 182+offset, "text-anchor": "middle", fill: "#abbdd1", "font-size": 13,
      }, canvas, canPlot ? "Missing telemetry is not an empty map." : "Event times can still be reviewed.");
    }
    return exactMarkers;
  }

  function timeLabel(moment) {
    const time = moment && moment.time;
    if (typeof time === "string" && time.trim()) return time;
    return typeof time === "number" && Number.isFinite(time) && time >= 0
      ? "+" + time.toFixed(1) + " s" : "Time unavailable";
  }

  function render(container, round, momentId, onMoment, options = {}) {
    if (!container || typeof container.replaceChildren !== "function") {
      throw new TypeError("A viewer container is required");
    }
    const seen = new Set();
    const real = round?.evidenceKind === "recorded";
    const map = real && window.BobbyLibrary?.mapMeta(round.mapKey || round.map || round.source?.mapName);
    const label = map?.label || "Recorded map";
    const profile = real ? window.BobbyLibrary?.projectionFor(round) || "unavailable" : "synthetic";
    const gridCanPlot = profile !== "unavailable";
    const artwork = real ? window.BobbySetposRadar : null;
    const backdropAvailable = Boolean(artwork?.backdropProfile(round));
    const artAligns = gridCanPlot && Boolean(artwork?.profile(round,profile));
    const gridFallbackCanPlot = gridCanPlot && (!backdropAvailable || artAligns || round?.mapKey === "de_dust2");
    let radar = artwork?.currentBackdrop(round) || null;
    let frame = radar ? RADAR_FRAME : BASE_FRAME;
    const side = real ? options.focusSide : "CT";
    const focusPlayerId = real ? options.focusPlayerId : null;
    const moments = (round && Array.isArray(round.moments) ? round.moments : []).filter(moment => {
      if (!moment || typeof moment.id !== "string" || !moment.id.trim() || seen.has(moment.id)) return false;
      seen.add(moment.id);
      return true;
    });
    const root = html("div", "bobby-viewer");
    root.setAttribute("data-bobby-projection", profile);
    const header = html("div", "bobby-viewer__header");
    const title = html("div", null);
    const momentLabel = html("div", "bobby-viewer__title");
    title.append(html("span", "bobby-viewer__kicker",
      (real ? label + " · real demo samples" : "Dust II schematic") +
      (round && round.round != null ? " / Round " + String(round.round) : "")),
    momentLabel);
    const clock = html("div", "bobby-viewer__clock");
    const time = html("span", null);
    const tick = html("span", null);
    time.setAttribute("data-bobby-time", "");
    tick.setAttribute("data-bobby-tick", "");
    clock.append(time, tick);
    header.append(title, clock);
    root.append(html("style", null, style), header);
    const canvas = svg("svg", {
      class: "bobby-viewer__schematic", viewBox: frame.viewBox, role: "img",
    }, root);

    const rail = html("label", "bobby-viewer__rail", real ? "Recorded samples" : "Sample positions");
    const slider = html("input", null);
    slider.type = "range";
    slider.min = 0;
    slider.max = Math.max(0, moments.length - 1);
    slider.step = 1;
    slider.setAttribute("data-bobby-scrub", "");
    slider.setAttribute("aria-label", "Seek evidence moments");
    if (moments.length > 1) {
      rail.append(slider);
      root.append(rail);
    }

    const foot = html("div", "bobby-viewer__foot");
    const presence = html("span", "bobby-viewer__presence");
    presence.setAttribute("role", "status");
    presence.setAttribute("aria-atomic", "true");
    const footNote=html("span",null,real
      ? gridCanPlot ? "Dotted lines connect samples, not a verified path between them." : "Evidence only: spatial projection is unavailable."
      : "Schematic, not an in-game radar or continuous replay");
    const credit=html("a",null,"Minimaps by setpos.gg");
    credit.setAttribute("href","https://setpos.gg");
    credit.setAttribute("target","_blank");
    credit.setAttribute("rel","noopener noreferrer");
    credit.toggleAttribute("hidden",!radar);
    foot.append(presence,footNote,credit);
    root.append(foot);
    let index = -1;
    let artAttemptFailed = !backdropAvailable;

    function select(wanted, notify) {
      if (notify && (container.firstChild !== root || !slider.isConnected ||
          !Number.isInteger(wanted) || wanted < 0 || wanted >= moments.length)) return;
      const changed = index !== wanted;
      index = wanted;
      const moment = moments[index];
      const waitingForMap = backdropAvailable && !radar && !artAttemptFailed;
      // Do not briefly show an unrelated grid while awaiting art where the frames have no verified join.
      const canPlot = radar ? artAligns : gridFallbackCanPlot && (!waitingForMap || artAligns);
      if (real) root.setAttribute("data-bobby-art", radar ? (artAligns ? "aligned" : "reference-only") : "none");
      const contact = real && options.contact?.tick === moment?.tick ? options.contact : null;
      const victim = contact && ["kill", "finalKill"].includes(contact.uiKind) ? String(contact.victimId) : null;
      const players = canPlot ? observedPlayers(moment, real, side, profile).filter(player => player.id !== victim) : [];
      const route = canPlot && focusPlayerId ? moments.slice(0, index + 1).map(m =>
        observedPlayers(m, true, side, profile).find(player => player.id === focusPlayerId)) : [];
      const hasExact = canPlot && ["attacker", "victim", "effect"].some(role => contactPoint(contact, moment?.tick, role, profile));
      const outside = profile === "candidate" && [
        ...(moment?.players || []).filter(player => !side || player?.side === side),
        contact?.attackerPosition, contact?.victimPosition, contact?.effect,
      ].some(point => point?.projectionStatus === "outside_overview");
      const canShowGrid = canPlot && (profile !== "candidate" || players.length > 0 || hasExact);
      const canShowMap = Boolean(radar) || canShowGrid;
      canvas.toggleAttribute("hidden", !canShowMap);
      const exactMarkers = canShowMap ? draw(canvas, players, {real, side, focusPlayerId, route, label, canPlot,
        contact, tick: moment?.tick, profile, radar, frame}) : (canvas.replaceChildren(), 0);
      root.setAttribute("data-bobby-space", players.length || exactMarkers ? "present" : outside ? "outside" : "unavailable");
      momentLabel.textContent = moment ? (moment.label || "Moment " + (index + 1)) : "No evidence moments";
      if (moment) {
        momentLabel.setAttribute("data-bobby-moment", moment.id);
        momentLabel.setAttribute("aria-current", "step");
      } else {
        momentLabel.removeAttribute("data-bobby-moment");
        momentLabel.removeAttribute("aria-current");
      }
      time.textContent = timeLabel(moment);
      tick.textContent = moment && Number.isInteger(moment.tick) && moment.tick >= 0
        ? "Tick " + moment.tick : "Tick unavailable";
      root.setAttribute("data-bobby-state", players.length || exactMarkers ? "positioned" : "unknown");
      root.setAttribute("data-bobby-selected", moment ? moment.id : "");
      const prefix = side ? side + " " : "";
      const positionStatus = radar && !artAligns
        ? "Illustrated map only · replay positions not aligned for this build. Recorded event times are still reviewable."
        : waitingForMap && !artAligns ? "Loading map reference · recorded event times are still reviewable."
        : !canPlot ? "Grid unavailable · recorded ticks and native labels are still reviewable."
        : !canShowGrid && outside ? "No selected positions within the candidate grid at this tick."
        : !canShowGrid ? "No qualified projected positions at this tick." : players.length
        ? players.length + " " + prefix + (players.length === 1 ? "position shown" : "positions shown")
        : "Position evidence unavailable";
      if (real) footNote.textContent = radar && !artAligns ? "Not an in-game radar."
        : !canPlot ? "Evidence only: spatial projection is unavailable."
        : "Dotted lines connect samples, not a verified path between them.";
      presence.textContent = positionStatus + (exactMarkers ? " · exact contact markers shown" : "") +
        (round && round.known === false ? " · Setup unknown" : "");
      slider.value = String(index);
      slider.setAttribute("aria-valuetext", momentLabel.textContent + ", " + time.textContent
        + ", " + tick.textContent);
      if (notify && changed && moment && typeof onMoment === "function") onMoment(moment.id);
    }

    slider.addEventListener("input", () => select(Number(slider.value), true));
    const initial = moments.findIndex(moment => moment.id === momentId);
    select(initial === -1 && moments.length ? 0 : initial, false);
    container.replaceChildren(root);
    if (typeof options.onRadarStatus === "function") {
      options.onRadarStatus(radar ? "shown" : backdropAvailable ? "loading" : "ineligible");
    }
    if (!radar && backdropAvailable) artwork.loadBackdrop(round).then(asset=>{
      if (radar || container.firstChild!==root) return;
      if (!asset) {
        artAttemptFailed=true; select(index,false);
        if (typeof options.onRadarStatus === "function") options.onRadarStatus("failed");
        return;
      }
      radar=asset; frame=RADAR_FRAME;
      canvas.setAttribute("viewBox",frame.viewBox);
      credit.removeAttribute("hidden");
      // Redraw only the current moment. Do not seek, refocus or invoke the evidence callback.
      select(index,false);
      if (typeof options.onRadarStatus === "function") options.onRadarStatus("shown");
    });
  }

  window.BobbyViewer = Object.freeze({render});
}());
