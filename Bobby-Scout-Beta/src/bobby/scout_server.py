"""Loopback-only beta for the local Scout Room. Run: python -m bobby.scout_server.

The browser supplies one binary recording, not a path on the machine. This
server never publishes, stores accounts, invokes the network, or serves demos.
The native decoder executes in a timed child process, not an OS sandbox.
"""

import argparse
import hashlib
import hmac
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.parse import unquote_to_bytes

from .scout_extract import MAP_CAPABILITIES, SUPPORTED_MAPS
from .scout_map_profiles import candidate_profile


DEMO_MAGIC = b"PBDEMS2\x00"
ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"
MAX_DEMO_BYTES = 512 * 1024 * 1024
MAX_COMPRESSED_BYTES = 256 * 1024 * 1024
MAX_ZSTD_WINDOW = 128 * 1024 * 1024
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
MAX_REGULATION_RESPONSE_BYTES = 24 * 1024 * 1024
SCOUT_MODES = ("pistols", "regulation")
COPY_CHUNK = 1024 * 1024
UPLOAD_SECONDS = 180
PARSE_SECONDS = 180
REGULATION_PARSE_SECONDS = 240
PICKER_SECONDS = 120
LIBRARY_ROUTES = frozenset({"inventory", "pick", "disconnect", "scout"})
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/paired-evidence.js": ("paired-evidence.js", "text/javascript; charset=utf-8"),
    "/trade-replay.js": ("trade-replay.js", "text/javascript; charset=utf-8"),
    "/trade-story.js": ("trade-story.js", "text/javascript; charset=utf-8"),
    "/viewer.js": ("viewer.js", "text/javascript; charset=utf-8"),
    "/setpos-radar.js": ("setpos-radar.js", "text/javascript; charset=utf-8"),
    "/radar-diagnostics.js": ("radar-diagnostics.js", "text/javascript; charset=utf-8"),
    "/sample.js": ("sample.js", "text/javascript; charset=utf-8"),
    "/library.js": ("library.js", "text/javascript; charset=utf-8"),
    "/prep-brief.js": ("prep-brief.js", "text/javascript; charset=utf-8"),
    "/first-kill.js": ("first-kill.js", "text/javascript; charset=utf-8"),
    "/opening-conversion.js": ("opening-conversion.js", "text/javascript; charset=utf-8"),
    "/flash-impact.js": ("flash-impact.js", "text/javascript; charset=utf-8"),
    "/opening-loadout.js": ("opening-loadout.js", "text/javascript; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
}
# Original setpos.gg drawings: expose only these immutable package assets.
# This is not a route for loading arbitrary paths or extracting game assets.
RADAR_ASSETS = {
    "/radar/cache-1024.png": ("radar/cache-1024.png", 26712,
        "ead1f3a6b707c06d921d48f1bccac73ffc94bb35692902e47b8668176003175c"),
    "/radar/mirage-1024.png": ("radar/mirage-1024.png", 61736,
        "29ee84f3f5c75ee375d5a368f65556388e9203cdac95416f0ca730ee2480a513"),
    "/radar/ancient-1024.png": ("radar/ancient-1024.png", 36176,
        "c411b136581bce466010def09e7518634bbb30ca98e812af9123f597097db16d"),
    "/radar/dust2-1024.png": ("radar/dust2-1024.png", 52374,
        "63c630150c2d85d3701f5c168164d802ab53e6af8d8a3d71eaf224166f2e5b96"),
    "/radar/anubis-1024.png": ("radar/anubis-1024.png", 56148,
        "43acca235021f7997d17381752363909d1eab02fc3512a19cbb3e3620aa32570"),
}


# Short, path-free desktop edition discriminator. The EXE can be identical
# between packages; this comes from the actual server/root the EXE opened.
# Keep this in lockstep with the independent expected edition in web/radar-diagnostics.js.
DESKTOP_PACKAGE_EDITION = "replay-review-maps-a5"
RADAR_DIAGNOSTIC_KEYS = {
    "/radar/dust2-1024.png": "de_dust2", "/radar/anubis-1024.png": "de_anubis",
    "/radar/mirage-1024.png": "de_mirage", "/radar/ancient-1024.png": "de_ancient",
    "/radar/cache-1024.png": "de_cache",
}


class RequestError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def _copy_body(source, output, size):
    """Hash only the inspected stream. Never buffer a complete request."""
    deadline = monotonic() + UPLOAD_SECONDS
    digest = hashlib.sha256()
    with output.open("xb") as target:
        while size:
            if monotonic() > deadline:
                raise RequestError(HTTPStatus.REQUEST_TIMEOUT, "Demo transfer took too long.")
            chunk = source.read1(min(size, COPY_CHUNK))
            if not chunk:
                raise RequestError(HTTPStatus.BAD_REQUEST, "The demo transfer was incomplete.")
            size -= len(chunk)
            digest.update(chunk)
            target.write(chunk)
    return digest.hexdigest()


def _expand_zst(compressed, demo):
    """Accept one complete, bounded Zstandard frame; reject trailing bytes.

    decompressobj supplies EOF/trailing-byte detection. Limit compressed
    input per call as well as total output so a small RLE block cannot trigger
    a single allocation proportional to the entire decoded file.
    """
    with compressed.open("rb") as source:
        head = source.read(18)
    if not head.startswith(ZSTD_MAGIC):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Expected a Zstandard demo frame.")
    try:
        import zstandard as zstd
    except ImportError as exc:
        raise RequestError(HTTPStatus.SERVICE_UNAVAILABLE,
                           "Install Bobby's beta dependencies for .dem.zst input.") from exc
    try:
        with compressed.open("rb") as source, demo.open("xb") as target:
            params = zstd.get_frame_parameters(head)
            if params.dict_id:
                raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY,
                                   "Dictionary-compressed demos are not supported.")
            if params.window_size > MAX_ZSTD_WINDOW:
                raise RequestError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                                   "The Zstandard frame needs a larger decompression window than allowed.")
            if (params.content_size != zstd.CONTENTSIZE_UNKNOWN
                    and params.content_size > MAX_DEMO_BYTES):
                raise RequestError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                                   "The unpacked demo exceeds 512 MiB.")
            decoder = zstd.ZstdDecompressor().decompressobj()
            digest = hashlib.sha256()
            written = 0
            while chunk := source.read(1024):
                decoded = decoder.decompress(chunk)
                written += len(decoded)
                if written > MAX_DEMO_BYTES:
                    raise RequestError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                                       "The unpacked demo exceeds 512 MiB.")
                if decoded:
                    digest.update(decoded)
                    target.write(decoded)
                if decoder.eof:
                    if decoder.unused_data or source.read(1):
                        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY,
                                           "Only a single Zstandard frame without trailing data is supported.")
                    return digest.hexdigest()
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The Zstandard frame is incomplete.")
    except zstd.ZstdError as exc:
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The Zstandard frame could not be decoded.") from exc


def _response_limit(mode):
    return MAX_REGULATION_RESPONSE_BYTES if mode == "regulation" else MAX_RESPONSE_BYTES


def _without_flash_followup(payload, mode):
    """Make a prior-version equivalent response without mutating the original."""
    rounds = payload.get("rounds")
    if mode != "regulation" or not isinstance(rounds, list):
        return None
    result = []
    removed = False
    for row in rounds:
        packet = row.get("flashFollowupEvidence") if isinstance(row, dict) else None
        if not isinstance(packet, dict) or packet.get("rule") != "bobby.flash.enemy_window.same_victim.firearm_hp.v1":
            result.append(row)
            continue
        owned = packet.get("addedMomentIds")
        if (type(owned) is not list or len(owned) > 320
                or any(not isinstance(mid, str) or not re.fullmatch(r"tick-[0-9]{1,16}", mid) for mid in owned)):
            # Not a packet issued by this worker; never use it to prune moments.
            result.append(row)
            continue
        stripped = {key: value for key, value in row.items() if key != "flashFollowupEvidence"}
        if owned and isinstance(row.get("moments"), list):
            removable = set(owned)
            stripped["moments"] = [m for m in row["moments"]
                                   if (not isinstance(m, dict) or not isinstance(m.get("id"), str)
                                       or m["id"] not in removable)]
        result.append(stripped)
        removed = True
    return {**payload, "rounds": result} if removed else None


def _write_worker_response(path, result, mode):
    # Bound the serialized worker data as it is written rather than allocate
    # another whole report string in the parser process.
    encoder = json.JSONEncoder(ensure_ascii=True, allow_nan=False, separators=(",", ":"))

    def write(payload):
        with path.open("wb") as output:
            size = 0
            for piece in encoder.iterencode(payload):
                data = piece.encode("ascii")
                size += len(data)
                if size > _response_limit(mode):
                    raise OverflowError
                output.write(data)

    try:
        try:
            write(result)
        except OverflowError:
            prior = _without_flash_followup(result, mode)
            if prior is None:
                raise
            write(prior)  # Once; an oversized prior-version report still fails.
    except OverflowError:
        path.write_bytes(b'{"error":"The replay evidence exceeds the beta response limit. Try pistol mode."}')
    except (TypeError, ValueError, RecursionError):
        path.write_bytes(b'{"error":"The decoder returned invalid data."}')


def _worker(path, result_path, team, overlay_path=None, overlay_sha=None, *, mode="pistols"):
    """Private command-line entry point; HTTP cannot select disk paths."""
    try:
        from .scout_extract import extract_scout_rounds
        # Preserve default pistol behavior while regulation is wired explicitly.
        options = {"mode": mode} if mode != "pistols" else {}
        if overlay_path is None:
            rows = extract_scout_rounds(path, team=team, **options)
        else:
            from .scout_callouts import load_overlay
            overlay = load_overlay(overlay_path, expected_map=None)
            if overlay.sha256 != overlay_sha:
                raise ValueError("The local callout overlay changed. Restart Bobby to use the new version.")
            rows = extract_scout_rounds(path, team=team, overlay=overlay, **options)
        result = {"rounds": rows}
    except (ValueError, ImportError) as exc:
        message = str(exc).replace(str(path), "selected demo")
        if overlay_path is not None:
            message = message.replace(str(overlay_path), "local callout overlay")
        result = {"error": message[:400]}
    except Exception:
        result = {"error": "The decoder could not read this demo with the beta's supported format."}
    _write_worker_response(result_path, result, mode)
    return 0


def _run_worker(path, team, *, overlay=None, mode="pistols"):
    result_path = path.with_name("result.json")
    # The worker needs no API credentials or arbitrary parent environment.
    # Preserve OS/Python defaults needed by Windows DLL and temp-file handling.
    env = {key: os.environ[key] for key in (
        "SystemRoot", "WINDIR", "PATH", "TEMP", "TMP", "TMPDIR", "LANG", "LC_CTYPE"
    ) if key in os.environ}
    src = str(Path(__file__).resolve().parents[1])
    env["PYTHONPATH"] = src
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    command = [sys.executable, "-m", "bobby.scout_server", "--worker",
               str(path), str(result_path), team or "", mode]
    if overlay is not None:
        overlay_path, overlay_sha = overlay
        command.extend([str(overlay_path), overlay_sha])
    try:
        process = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, env=env,
                                 timeout=REGULATION_PARSE_SECONDS if mode == "regulation" else PARSE_SECONDS,
                                 cwd=path.parent)
    except subprocess.TimeoutExpired as exc:
        raise RequestError(HTTPStatus.GATEWAY_TIMEOUT, "Demo parsing exceeded the beta time limit.") from exc
    if process.returncode != 0 or not result_path.is_file():
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The native decoder could not complete this demo.")
    if result_path.stat().st_size > _response_limit(mode):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The replay evidence exceeds the beta response limit.")
    result = json.loads(result_path.read_bytes())
    if not isinstance(result, dict):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The decoder returned invalid data.")
    if isinstance(result.get("error"), str) and result["error"]:
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, result["error"])
    return result.get("rounds")


def _regulation_coverage(ledger, numbers):
    """Validate the extractor's recorded coverage; 13–6 can fully end at R19."""
    if not isinstance(ledger, dict) or numbers != list(range(1, len(numbers) + 1)):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Verified regulation rounds must form one chronological prefix.")
    state, count = ledger.get("state"), ledger.get("verifiedRounds")
    stop = ledger.get("stopReason")
    if (state not in ("complete", "partial", "unverified") or type(count) is not int
            or count != len(numbers) or not isinstance(stop, str) or not stop or len(stop) > 180):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid recorded regulation coverage.")
    complete = state == "complete"
    following = ledger.get("nextRoundNumber")
    if complete:
        if (following is not None or stop not in ("regulation_decided", "regulation_round_cap")
                or count < 13 or (stop == "regulation_round_cap" and count != 24)):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Regulation-end evidence is inconsistent.")
        reason = f"Recorded regulation ended in round {count}."
    else:
        if type(following) is not int or following != count + 1 or count >= 24:
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Partial regulation coverage is inconsistent.")
        reason = (f"Only the first {count} regulation rounds could be verified. "
                  f"Round {following} and later are not assumed to have played.")
    return {"state": state, "complete": complete, "reason": reason, "stopReason": stop,
            "returnedRoundNumbers": numbers,
            "unverifiedRoundNumbers": [] if complete else list(range(count + 1, 25))}


_NATIVE_OVERTIME_PROPERTY = "CCSGameRulesProxy.CCSGameRules.m_nOvertimePlaying"
_UNKNOWN_OVERTIME_REASONS = frozenset({
    "tied_regulation_unverified", "contiguous_native_overtime_boundary_unverified",
    "native_overtime_signal_unverified",
})
_OVERTIME_EVIDENCE_KEYS = frozenset({
    "event", "tickClock", "regulationScoreEndTick", "roundStartTick",
    "freezeEndTick", "completedBeforeFreeze", "nativeProperty", "nativeValue",
    "nativeGamePhase",
})


def _not_established(reason="native_overtime_signal_unverified"):
    return {"state": "not_established", "reason": reason, "evidence": None}


def _overtime_observation(flag, tied_score_end):
    if (not isinstance(flag, dict) or set(flag) != {"state", "reason", "evidence"}
            or flag.get("state") != "observed"
            or flag.get("reason") != "native_overtime_freeze_observed"):
        return None
    evidence = flag["evidence"]
    if not isinstance(evidence, dict) or set(evidence) != _OVERTIME_EVIDENCE_KEYS:
        return None
    score, start, freeze = (evidence[key] for key in (
        "regulationScoreEndTick", "roundStartTick", "freezeEndTick"))
    value = evidence["nativeValue"]
    game_phase = evidence["nativeGamePhase"]
    if (evidence["event"] != "round_freeze_end" or evidence["tickClock"] != "demo"
            or evidence["nativeProperty"] != _NATIVE_OVERTIME_PROPERTY
            or type(evidence["completedBeforeFreeze"]) is not int
            or evidence["completedBeforeFreeze"] != 24
            or type(value) is not int or not 0 < value <= 2**31 - 1
            or (game_phase is not None and (type(game_phase) is not int or not 0 <= game_phase <= 2**31 - 1))
            or any(type(tick) is not int for tick in (score, start, freeze))
            or score != tied_score_end or not 0 <= score < start < freeze <= 2**53 - 1):
        return None
    return {"state": "observed", "reason": "native_overtime_freeze_observed",
            "evidence": {key: evidence[key] for key in sorted(_OVERTIME_EVIDENCE_KEYS)}}


def _recording_overtime(rows, ledger, coverage):
    """One optional recording status; never append an overtime round."""
    sources = [row["source"] for row in rows]
    flags = [source.get("overtimeCoverage") for source in sources]
    if not any(flag is not None for flag in flags):
        return None  # prior extractor and legacy pistol payloads have no marker
    if not all(isinstance(flag, dict) for flag in flags):
        return _not_established()
    first = flags[0]
    reason = first.get("reason")
    if (first.get("state") == "not_established" and first.get("evidence") is None
            and isinstance(reason, str) and reason in _UNKNOWN_OVERTIME_REASONS
            and all(flag == first for flag in flags)):
        return _not_established(reason)
    wins = ledger.get("initialSideWins")
    if (len(rows) != 24 or coverage["complete"] is not True
            or coverage["stopReason"] != "regulation_round_cap"
            or not isinstance(wins, dict) or set(wins) != {"CT", "T"}
            or any(type(value) is not int or value != 12 for value in wins.values())):
        return _not_established("tied_regulation_unverified")
    # Independently check both historical side totals and the last native
    # score tick. Mode validation already guaranteed canonical R1..R24.
    tally = {"CT": 0, "T": 0}
    for number, source in enumerate(sources, 1):
        side = source.get("winnerSide")
        if side not in ("CT", "T"):
            return _not_established("tied_regulation_unverified")
        initial = side if number <= 12 else ("CT" if side == "T" else "T")
        tally[initial] += 1
    score = sources[-1].get("scoreEndTick")
    if (tally != wins or type(score) is not int
            or score != sources[-1].get("roundEndTick")):
        return _not_established("tied_regulation_unverified")
    verified = [_overtime_observation(flag, score) for flag in flags]
    if verified[0] is None or not all(flag == verified[0] for flag in verified):
        return _not_established()
    return verified[0]


def _projection_metadata(source, map_key, *, strict):
    """Check one exact map's renderer; a demo header is not a geometry fingerprint."""
    capability = MAP_CAPABILITIES.get(map_key, {})
    expected_id = capability.get("projectionId")
    family = capability.get("projectionPatchFamily")
    projection = source.get("projection")
    patch = source.get("patchVersion")
    if patch is not None and not (
            (type(patch) is str and 1 <= len(patch) <= 32 and all(c.isprintable() for c in patch))
            or (type(patch) is int and 0 <= patch <= 10**12)):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid native demo patch metadata.")
    if projection is not None and (
            not isinstance(projection, str) or expected_id is None or projection != expected_id):
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The replay projection belongs to a different map.")
    config = source.get("projectionConfig")
    profile = source.get("projectionProfile")
    candidate = candidate_profile(map_key, patch) if family is not None else None
    if projection is not None and family is not None:
        if (candidate is None or candidate.profile_id != projection
                or source.get("projectionMode") != "coordinate_only"
                or source.get("projectionStatus") != "candidate_projected"):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The candidate projection does not match this demo patch.")
        fixed = {"originX": candidate.origin_x, "originY": candidate.origin_y,
                 "scale": float(candidate.world_units_per_pixel),
                 "referencePixels": candidate.reference_pixels}
        if (not isinstance(config, dict)
                or any(type(config.get(key)) not in (int, float) or config[key] != value
                       for key, value in fixed.items())
                or not isinstance(profile, dict) or profile.get("id") != projection
                or profile.get("patchFamily") != candidate.patch_version
                or profile.get("overviewSha256") != candidate.overview_sha256
                or profile.get("candidateOnly") is not True
                or profile.get("mapArchiveVerified") is not False
                or profile.get("geometryVerified") is not False):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid coordinate-only projection provenance.")
        selected_mode, status = "coordinate_only", "candidate_projected"
        reason = "Coordinate-only overview; the recording's exact map archive and geometry are not verified."
    elif projection is None:
        if (config is not None or profile is not None
                or (strict and family is not None and (
                    source.get("projectionMode") != "evidence_only"
                    or source.get("projectionStatus") != "patch_not_verified"))):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Unavailable coordinate projection cannot include a transform.")
        selected_mode = "evidence_only"
        status = "patch_not_verified" if family is not None and candidate is None else "unavailable"
        detail = source.get("projectionUnavailableReason")
        reason = (detail if isinstance(detail, str) and 0 < len(detail) <= 350 and detail.isprintable()
                  else "No coordinate projection was verified. Review native evidence where recorded.")
    else:
        selected_mode, status = "schematic", "schematic_projected"
        reason = "Schematic positions only; game geometry is not verified."
    return {"id": projection, "available": projection is not None,
            "mode": selected_mode, "status": status, "patchVersion": patch,
            "patchFamily": family, "patchMatchesFamily": (candidate is not None) if family else None,
            "geometryVerified": False, "reason": reason}


def _recording_payload(result, digest, name, team, *, strict_map=False, mode="pistols"):
    """Wrap one recording, never batch files or conflate separate captures."""
    regulation = mode == "regulation"
    legacy = isinstance(result, dict) and not regulation
    rounds = [result] if legacy else result
    limit = 24 if regulation else 2
    if not isinstance(rounds, list) or not 1 <= len(rounds) <= limit:
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY,
                           "No supported regulation rounds were returned." if regulation
                           else "No supported pistol rounds were returned.")
    indexed, bounds = {}, {}
    round_ids = set()
    map_name = map_key = ledger = projection = None
    for row in rounds:
        if not isinstance(row, dict) or not isinstance(row.get("moments"), list):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "No supported replay snapshots were returned.")
        source = row.get("source") or {}
        if not isinstance(source, dict):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid replay provenance.")
        number = row.get("round")
        half = source.get("regulationHalf", 1 if legacy else None)
        if (type(number) is not int or not 1 <= number <= 24 or number in indexed
                or type(half) is not int or half != (1 if number <= 12 else 2)
                or (not regulation and number not in (1, 13))):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid or duplicate regulation round evidence.")
        if regulation:
            start = source.get("roundStartTick")
            freeze = source.get("freezeEndTick")
            end = source.get("roundEndTick")
            phase = "regulation_pistol" if number in (1, 13) else "regulation_buy"
            candidate = source.get("roundLedgerCoverage")
            if (source.get("reportMode") != "regulation" or source.get("roundPhase") != phase
                    or type(source.get("roundNumber")) is not int or source["roundNumber"] != number
                    or source.get("tickClock") != "demo"
                    or any(type(tick) is not int for tick in (start, freeze, end))
                    or not 0 <= start <= freeze < end or not isinstance(candidate, dict)):
                raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid regulation phase or native round clock.")
            if ledger is not None and ledger != candidate:
                raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Rounds disagree on recording coverage.")
            ledger = candidate
            bounds[number] = (start, end)
        round_id = row.get("id")
        if not legacy and (not isinstance(round_id, str) or not round_id.strip() or round_id in round_ids):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Invalid or duplicate replay round identifier.")
        if not legacy:
            round_ids.add(round_id)
        row_map = row.get("map")
        row_key = source.get("mapName")
        if not isinstance(row_map, str) or not row_map.strip():
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The recording map could not be verified.")
        if row_key is not None and (not isinstance(row_key, str) or SUPPORTED_MAPS.get(row_key) != row_map):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The extracted map name disagrees with its native identity.")
        if row_key is None:
            if strict_map or regulation:
                raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The recording has no verified native map identity.")
            # Compatibility with injected fixture analyzers, not native parsing.
            row_key = next((key for key, label in SUPPORTED_MAPS.items() if label == row_map), None)
        if map_name is not None and (row_map, row_key) != (map_name, map_key):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Rounds disagree on the map of this recording.")
        map_name, map_key = row_map, row_key
        transform = _projection_metadata(source, row_key, strict=strict_map)
        if projection is not None and projection != transform:
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Rounds disagree on the recording patch or projection.")
        projection = transform
        if source.get("demoSha256", digest) != digest:
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Replay evidence uses a different recording digest.")
        indexed[number] = row
    if 1 not in indexed:
        raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The first regulation round was not verified.")
    numbers = sorted(indexed)
    coverage = None
    if regulation:
        coverage = _regulation_coverage(ledger, numbers)
        if any(bounds[left][1] >= bounds[right][0] for left, right in zip(numbers, numbers[1:])):
            raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "Verified regulation windows overlap or run out of order.")
    first = indexed[1]
    source = first.get("source") or {}
    reason = coverage["reason"] if coverage is not None else source.get("phaseCoverage")
    if not isinstance(reason, str) or not reason.strip():
        reason = "No verified second-half regulation pistol was returned from this recording."
    halves = sorted({1 if number <= 12 else 2 for number in numbers})
    recording = {"sha256": digest, "sourceName": name, "map": map_name, "mapKey": map_key,
                 "patchVersion": projection["patchVersion"], "projection": projection,
                 "availableHalves": halves,
                 "missingHalves": [] if 2 in halves else [{"half": 2, "reason": reason}]}
    replay_rows = [indexed[number] for number in numbers]
    if coverage is not None:
        recording["roundCoverage"] = coverage
        overtime = _recording_overtime(replay_rows, ledger, coverage)
        if overtime is not None:
            recording["coverage"] = {"overtimeCoverage": overtime}
    # One vetted recording-level status prevents a per-round consumer from
    # mistaking an inconsistent or inherited native flag for verified OT.
    replay_rows = [
        {**row, "source": {key: value for key, value in row["source"].items()
                           if key != "overtimeCoverage"}}
        if isinstance(row.get("source"), dict) and "overtimeCoverage" in row["source"] else row
        for row in replay_rows
    ]
    return {"team": first.get("team") or team or "Recorded CT team",
            "mode": mode, "map": map_name, "mapKey": map_key,
            "rounds": replay_rows,
            "demoSha256": digest, "sourceName": name, "recording": recording}


def _select_overlay(path):
    if path is None:
        return None
    try:
        selected = path.resolve(strict=True)
        if not selected.is_file():
            raise ValueError("The optional callout overlay must be a local JSON file.")
        from .scout_callouts import load_overlay
        overlay = load_overlay(selected, expected_map=None)
        if overlay.map_name not in SUPPORTED_MAPS:
            raise ValueError("The optional callout overlay is for an unsupported map.")
    except OSError as exc:
        raise ValueError("The optional local callout overlay could not be opened.") from exc
    # Pin the validated contents without copying the user file. A new parser
    # worker rereads that same local file and rejects it if its hash changes.
    return selected, overlay.sha256


class ScoutRequestHandler(BaseHTTPRequestHandler):
    # Close every request. No cross-request body confusion or keep-alive.
    protocol_version = "HTTP/1.0"
    server_version = "BobbyScout"
    sys_version = ""

    def setup(self):
        self.request.settimeout(30)
        super().setup()

    def log_message(self, fmt, *args):
        # The server intentionally keeps no application request/file log.
        pass

    def _valid_host(self):
        return self.headers.get_all("Host") == [self.server.authority]

    def _valid_origin(self):
        return self._valid_host() and self.headers.get_all("Origin") == ["http://" + self.server.authority]

    def _finish(self, status, body, content_type):
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        # The viewer decodes a hash-checked same-origin raster via a local Blob.
        image_policy = "img-src 'self' blob:; " if content_type.startswith("text/html") else ""
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; connect-src 'self'; script-src 'self'; " + image_policy +
                         "style-src 'self' 'unsafe-inline'; object-src 'none'; "
                         "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, payload):
        def encode(value):
            return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("ascii")

        mode = payload.get("mode")
        encoded = encode(payload)
        if len(encoded) > _response_limit(mode):
            prior = _without_flash_followup(payload, mode)
            if prior is not None:
                encoded = encode(prior)
            if len(encoded) > _response_limit(mode):
                status = HTTPStatus.UNPROCESSABLE_ENTITY
                encoded = b'{"error":"The replay evidence exceeds the beta response limit. Try pistol mode."}'
        self._finish(status, encoded, "application/json; charset=utf-8")

    def do_GET(self):
        if not self._valid_host():
            self._json(HTTPStatus.FORBIDDEN, {"error": "Use the exact loopback address shown by Bobby."})
            return
        path = self.path.partition("?")[0]
        if path == "/api/health":
            self._json(HTTPStatus.OK, {"ok": True, "api": "bobby-scout",
                                      "maxDemoBytes": MAX_DEMO_BYTES,
                                      "maxCompressedBytes": MAX_COMPRESSED_BYTES,
                                      "supportsSecondPistol": True,
                                      "scoutModes": list(SCOUT_MODES),
                                      "supportedMaps": [
                                          {"key": key, "label": label,
                                           **{prop: MAP_CAPABILITIES[key][prop] for prop in (
                                               "events", "projectionId", "projectionMode", "projectionPatchFamily")}}
                                          for key, label in SUPPORTED_MAPS.items()],
                                      "calloutOverlayConfigured": self.server.overlay is not None,
                                      "rememberedLibraryAvailable": self.server.library is not None,
                                      "desktopPackage": {
                                          "edition": DESKTOP_PACKAGE_EDITION,
                                          "radarAssets": self.server.radar_asset_state,
                                      }})
        elif path in self.server.assets:
            body, content_type = self.server.assets[path]
            self._finish(HTTPStatus.OK, body, content_type)
        elif path == "/favicon.ico":
            self._finish(HTTPStatus.NO_CONTENT, b"", "image/x-icon")
        else:
            self._json(HTTPStatus.NOT_FOUND, {"error": "Unknown local page or API route."})

    do_HEAD = do_GET

    def _encoded_header(self, key, required=False):
        values = self.headers.get_all(key)
        if not values:
            if required:
                raise RequestError(HTTPStatus.BAD_REQUEST, "Choose a demo file in the local app.")
            return None
        if len(values) != 1 or len(values[0]) > 2048:
            raise RequestError(HTTPStatus.BAD_REQUEST, "Invalid file or team header.")
        try:
            decoded = unquote_to_bytes(values[0]).decode("utf-8")
        except UnicodeError as exc:
            raise RequestError(HTTPStatus.BAD_REQUEST, "Invalid file or team text encoding.") from exc
        if len(decoded) > 255 or any(ord(char) < 32 or ord(char) == 127 for char in decoded):
            raise RequestError(HTTPStatus.BAD_REQUEST, "Invalid file or team text.")
        return decoded

    @staticmethod
    def _demo_kind(name, size):
        if not isinstance(name, str) or not name or "/" in name or "\\" in name:
            raise RequestError(HTTPStatus.BAD_REQUEST, "Provide a filename, not a local path.")
        compressed = name.lower().endswith(".dem.zst")
        if not compressed and not name.lower().endswith(".dem"):
            raise RequestError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Choose a CS2 .dem or .dem.zst file.")
        if not size:
            raise RequestError(HTTPStatus.BAD_REQUEST, "The selected file is empty.")
        if size > (MAX_COMPRESSED_BYTES if compressed else MAX_DEMO_BYTES):
            raise RequestError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                               "The file exceeds the beta limit (512 MiB .dem, 256 MiB .dem.zst).")
        return compressed

    def _analyze_staged_demo(self, source, name, *, team=None, digest=None, mode="pistols"):
        compressed = self._demo_kind(name, source.stat().st_size)
        demo = source.with_name("selected.dem")
        if compressed:
            digest = _expand_zst(source, demo)
        elif source != demo:
            source.replace(demo)
        with demo.open("rb") as stream:
            if stream.read(8) != DEMO_MAGIC:
                raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The file is not a CS2 PBDEMS2 recording.")
            if digest is None:
                hasher = hashlib.sha256(DEMO_MAGIC)
                while block := stream.read(COPY_CHUNK):
                    hasher.update(block)
                digest = hasher.hexdigest()
        # Legacy injected analyzers still take two arguments for pistol mode.
        result = (self.server.analyzer(demo, team, mode=mode) if mode != "pistols"
                  else self.server.analyzer(demo, team))
        return _recording_payload(result, digest, name, team, strict_map=self.server.strict_map, mode=mode)

    def _scout(self):
        if not self._valid_origin():
            raise RequestError(HTTPStatus.FORBIDDEN, "Open the local Bobby address directly to scout a file.")
        # Do not accept form submissions, compressed HTTP bodies, chunked
        # transfers, or ambiguous encodings. .zst is an explicit file input.
        if (self.headers.get_all("Content-Type") != ["application/octet-stream"]
                or self.headers.get_all("Transfer-Encoding") or self.headers.get_all("Content-Encoding")):
            raise RequestError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Send one demo as a raw binary file.")
        modes = self.headers.get_all("X-Bobby-Scout-Mode") or []
        if len(modes) > 1 or (modes and modes[0] not in SCOUT_MODES):
            raise RequestError(HTTPStatus.BAD_REQUEST, "Choose a scout mode: pistols or regulation.")
        mode = modes[0] if modes else "pistols"
        name = self._encoded_header("X-Bobby-Demo-Name", required=True)
        team = (self._encoded_header("X-Bobby-Team") or "").strip() or None
        lengths = self.headers.get_all("Content-Length") or []
        if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,12}", lengths[0]):
            raise RequestError(HTTPStatus.LENGTH_REQUIRED, "A single known upload size is required.")
        size = int(lengths[0])
        compressed = self._demo_kind(name, size)
        with TemporaryDirectory(prefix="bobby-scout-") as directory:
            filename = "selected.dem.zst" if compressed else "selected.dem"
            source = Path(directory, filename)
            digest = _copy_body(self.rfile, source, size)
            return self._analyze_staged_demo(source, name, team=team, digest=digest, mode=mode)

    def _library_request(self, action):
        connection = self.server.library
        if connection is None:
            raise RequestError(HTTPStatus.NOT_FOUND, "Remembered folders require the local Bobby launcher.")
        service, token, picker = connection
        values = self.headers.get_all("X-Bobby-Library-Token") or []
        if (not self._valid_origin() or len(values) != 1
                or not re.fullmatch(r"[a-f0-9]{64}", values[0])
                or not hmac.compare_digest(values[0], token)):
            raise RequestError(HTTPStatus.FORBIDDEN, "Open Bobby from the local launcher to use your folder.")
        if self.headers.get_all("Transfer-Encoding") or self.headers.get_all("Content-Encoding"):
            raise RequestError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Unexpected folder request encoding.")
        lengths = self.headers.get_all("Content-Length") or []
        if action != "scout" and lengths not in ([], ["0"]):
            raise RequestError(HTTPStatus.BAD_REQUEST, "Folder control requests do not accept paths or request data.")
        try:
            if action == "inventory":
                return service.inventory()
            if action == "pick":
                path = _pick_library_folder(picker)
                if path is None:
                    return {**service.inventory(), "cancelled": True}
                return service.configure(path)
            if action == "disconnect":
                return service.forget()
        except RequestError:
            raise
        except (OSError, ValueError):
            raise RequestError(HTTPStatus.CONFLICT, "Could not access or update the remembered folder.") from None

        entry_id, mode = self._read_library_selection(lengths)
        with TemporaryDirectory(prefix="bobby-scout-") as directory:
            source = Path(directory, "library-source")
            try:
                entry = service.snapshot(entry_id, source)
            except (OSError, ValueError, KeyError):
                raise RequestError(HTTPStatus.CONFLICT,
                                   "This recording is no longer available. Refresh the folder list.") from None
            if not isinstance(entry, dict):
                raise RequestError(HTTPStatus.UNPROCESSABLE_ENTITY, "The selected file has no recording metadata.")
            return self._analyze_staged_demo(source, entry.get("name"), mode=mode)

    def _read_library_selection(self, lengths):
        if (self.headers.get_all("Content-Type") != ["application/json"]
                or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,4}", lengths[0])
                or not 0 < int(lengths[0]) <= 1024):
            raise RequestError(HTTPStatus.BAD_REQUEST, "Select one recording ID from the local folder list.")
        length = int(lengths[0])
        body = self.rfile.read(length)
        try:
            if len(body) != length or not body.lstrip().startswith(b"{"):
                raise ValueError
            pairs = json.loads(body.decode("utf-8"), object_pairs_hook=lambda members: members)
            arguments = dict(pairs)
            if len(arguments) != len(pairs) or set(arguments) not in ({"id"}, {"id", "mode"}):
                raise ValueError
            entry_id = arguments["id"]
            mode = arguments.get("mode", "pistols")
            if not isinstance(entry_id, str) or not re.fullmatch(r"[a-f0-9]{32}", entry_id):
                raise ValueError
        except (UnicodeError, ValueError, TypeError, IndexError, RecursionError):
            raise RequestError(HTTPStatus.BAD_REQUEST, "Select one recording ID; local paths are not accepted.") from None
        if mode not in SCOUT_MODES:
            raise RequestError(HTTPStatus.BAD_REQUEST, "Choose a scout mode: pistols or regulation.")
        return entry_id, mode

    def do_POST(self):
        try:
            if self.path == "/api/scout":
                response = self._scout()
            elif self.path.startswith("/api/library/") and self.path[13:] in LIBRARY_ROUTES:
                response = self._library_request(self.path[13:])
            else:
                raise RequestError(HTTPStatus.NOT_FOUND, "Unknown local API route.")
        except RequestError as exc:
            self._json(exc.status, {"error": str(exc)})
        except TimeoutError:
            self._json(HTTPStatus.REQUEST_TIMEOUT, {"error": "The local demo transfer timed out."})
        except (OSError, ValueError):
            self._json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": "The selected demo could not be read."})
        else:
            self._json(HTTPStatus.OK, response)


class ScoutServer(HTTPServer):
    allow_reuse_address = False

    def __init__(self, port, web_dir, analyzer, overlay, library=None):
        # Cache only the known web app files; never follow client paths.
        self.assets = {}
        for route, (file, media_type) in ASSETS.items():
            self.assets[route] = ((web_dir / file).read_bytes(), media_type)
        assets_root = web_dir.resolve()
        self.radar_asset_state = {}
        for route, (file, size, sha) in RADAR_ASSETS.items():
            key = RADAR_DIAGNOSTIC_KEYS[route]
            self.radar_asset_state[key] = "invalid"
            try:
                path = (web_dir / file).resolve(strict=True)
                if not path.is_relative_to(assets_root) or not path.is_file():
                    continue
                with path.open("rb") as asset:
                    content = asset.read(size + 1)
            except FileNotFoundError:
                self.radar_asset_state[key] = "missing"
                continue
            except (OSError, RuntimeError):
                continue
            if len(content) == size and hashlib.sha256(content).hexdigest() == sha:
                self.assets[route] = (content, "image/png")
                self.radar_asset_state[key] = "ready"
        self.overlay = overlay
        self.library = library
        self.strict_map = analyzer is None
        self.analyzer = analyzer or self._analyze
        super().__init__(("127.0.0.1", port), ScoutRequestHandler)
        self.authority = f"127.0.0.1:{self.server_port}"

    def _analyze(self, demo, team, *, mode="pistols"):
        return _run_worker(demo, team, overlay=self.overlay, mode=mode)


def _launcher_library():
    """Only the native launcher enables this; the browser cannot specify paths."""
    token = os.environ.get("BOBBY_LIBRARY_TOKEN") or ""
    config = os.environ.get("BOBBY_LIBRARY_CONFIG")
    picker = os.environ.get("BOBBY_PICKER_EXE")
    if not config or not picker or not re.fullmatch(r"[a-f0-9]{64}", token):
        return None
    config, picker = Path(config), Path(picker)
    if not (config.is_absolute() and picker.is_absolute() and picker.is_file()):
        return None
    try:
        from .scout_library import ScoutLibrary
    except ModuleNotFoundError as exc:
        if exc.name != "bobby.scout_library":
            raise
        return None  # staged release may omit the optional remembered-library service
    service = ScoutLibrary(config, cap_bytes=MAX_DEMO_BYTES, compressed_cap_bytes=MAX_COMPRESSED_BYTES)
    return service, token, picker


def _pick_library_folder(picker):
    # Run the same local launcher helper, never a shell or browser input.
    env = {key: os.environ[key] for key in (
        "SystemRoot", "WINDIR", "PATH", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"
    ) if key in os.environ}
    try:
        process = subprocess.run([str(picker), "--bobby-choose-folder"],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, timeout=PICKER_SECONDS,
                                 cwd=picker.parent, env=env, check=False)
        if process.returncode or len(process.stdout) > 32768:
            raise ValueError
        result = json.loads(process.stdout.decode("utf-8"))
        if not isinstance(result, dict):
            raise ValueError
        if result == {"status": "cancelled"}:
            return None
        path = result.get("path")
        if set(result) != {"status", "path"} or result["status"] != "selected" or not isinstance(path, str):
            raise ValueError
        selected = Path(path)
        if not selected.is_absolute():
            raise ValueError
        return selected
    except (OSError, ValueError, subprocess.TimeoutExpired):
        raise RequestError(HTTPStatus.CONFLICT, "The native folder chooser did not complete.") from None


def create_server(port=0, web_dir=None, analyzer=None, *, callouts=None, library=None):
    if web_dir is None:
        repo_web = Path(__file__).resolve().parents[2] / "web"
        web_dir = repo_web if (repo_web / "index.html").is_file() else Path.cwd() / "web"
    overlay = _select_overlay(Path(callouts)) if callouts is not None else None
    return ScoutServer(port, Path(web_dir), analyzer, overlay, library)


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    if args[:1] == ["--worker"] and len(args) in (3, 4, 6):
        return _worker(Path(args[1]), Path(args[2]), (args[3] or None) if len(args) >= 4 else None,
                       Path(args[4]) if len(args) == 6 else None,
                       args[5] if len(args) == 6 else None)

    if args[:1] == ["--worker"] and len(args) in (5, 7) and args[4] in SCOUT_MODES:
        return _worker(Path(args[1]), Path(args[2]), args[3] or None,
                       Path(args[5]) if len(args) == 7 else None,
                       args[6] if len(args) == 7 else None, mode=args[4])

    cli = argparse.ArgumentParser(description="Serve Bobby privately on 127.0.0.1.")
    cli.add_argument("--port", type=int, choices=range(65536), metavar="PORT", default=8765)
    cli.add_argument("--web-dir", type=Path, help="Local folder containing the Bobby web app")
    cli.add_argument("--callouts", type=Path, help="Optional local callout overlay JSON; not served or uploaded")
    opts = cli.parse_args(args)
    try:
        with create_server(opts.port, opts.web_dir, callouts=opts.callouts, library=_launcher_library()) as server:
            print(f"Bobby Scout · http://{server.authority}/", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        return 0
    except (OSError, ValueError) as exc:
        print(f"Bobby could not start: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
