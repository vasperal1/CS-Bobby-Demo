"""Package Bobby's local Windows beta, never local replays, overlays or run artifacts."""
import argparse
import hashlib
from pathlib import Path
import re
import struct
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
ROOT_DOCS = [
    "README.md", "START-HERE.md", "WINDOWS-QUICKSTART.md", "THIRD_PARTY_NOTICES.md",
    "pyproject.toml", "requirements-beta.txt", "Start-Bobby.cmd", "Bobby-Scout-Preview.html",
]
TREE = {
    "src/bobby": {".py", ".sql"},
    "web": {".html", ".js", ".css", ".py", ".md"},
    "docs": {".md", ".dot", ".svg"},
    "launcher": {".go", ".md", ".txt", ".mod", ".sum"},
    "design": {".py", ".sql"},
    "tests": {".py", ".js"},
    "scripts": {".py"},
}
FIXTURES = [
    "fixtures/README.md", "fixtures/synthetic.csdm.json",
    "fixtures/synthetic_mirage.json", "fixtures/synthetic_cs2df.zip",
]
# Allow only these exact artwork and license bytes; never glob image files.
RADAR_PINS = {
    'web/radar/cache-1024.png': "ead1f3a6b707c06d921d48f1bccac73ffc94bb35692902e47b8668176003175c",
    'web/radar/mirage-1024.png': '29ee84f3f5c75ee375d5a368f65556388e9203cdac95416f0ca730ee2480a513',
    'web/radar/ancient-1024.png': 'c411b136581bce466010def09e7518634bbb30ca98e812af9123f597097db16d',
    'web/radar/SETPos-CC-BY-4.0.txt': '9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411',
    'web/radar/anubis-1024.png': '43acca235021f7997d17381752363909d1eab02fc3512a19cbb3e3620aa32570',
    'web/radar/dust2-1024.png': '63c630150c2d85d3701f5c168164d802ab53e6af8d8a3d71eaf224166f2e5b96',
}
UNRELEASED_PROFILES = {"scout_map_profiles.py", "test_scout_map_profiles.py"}
PRIVATE_PROTOTYPES = {"scout_reconciliation.py", "test_scout_reconciliation.py",
                      "scout_overtime_ledger.py", "test_scout_overtime_ledger.py"}
DENIED_DIRS = {"__pycache__", "node_modules", ".git", ".venv", "downloads", "outputs"}
SECRET_PATTERN = re.compile(rb"https://drive\.google\.com/(?:file|drive)/|76561198[0-9]{9}")
MAX_SOURCE = 512 * 1024
MAX_EXE = 16 * 1024 * 1024


def is_pe_x64(data):
    if len(data) < 64 or len(data) > MAX_EXE or data[:2] != b"MZ":
        return False
    offset, = struct.unpack_from("<I", data, 0x3C)
    return offset + 6 <= len(data) and data[offset:offset + 6] == b"PE\0\0\x64\x86"


def collect(include_candidate_maps=False):
    if (not include_candidate_maps and
            "from .scout_map_profiles import" in (ROOT / "src/bobby/scout_extract.py").read_text()):
        raise ValueError("This extractor requires the candidate map profiles; test and opt in explicitly")
    expected = {ROOT / p for p in ROOT_DOCS + FIXTURES}
    for folder, types in TREE.items():
        for entry in (ROOT / folder).rglob("*"):
            rel = entry.relative_to(ROOT)
            if any(part in DENIED_DIRS or part.startswith(".") for part in rel.parts):
                continue
            if (entry.name in PRIVATE_PROTOTYPES or
                    (entry.name in UNRELEASED_PROFILES and not include_candidate_maps)):
                continue
            if entry.suffix.lower() in types and entry.is_file():
                expected.add(entry)
    expected.update(ROOT / rel for rel in RADAR_PINS)
    for p in expected:
        if not p.is_file() or p.is_symlink() or ROOT not in p.resolve().parents:
            raise ValueError(f"Missing or unsupported source: {p.relative_to(ROOT)}")
        if p.stat().st_size > MAX_SOURCE:
            raise ValueError(f"Source should be small: {p.relative_to(ROOT)}")
        if p.suffix != ".zip" and SECRET_PATTERN.search(p.read_bytes()):
            raise ValueError(f"Review possible private reference before packaging: {p.relative_to(ROOT)}")
    for rel, digest in RADAR_PINS.items():
        if hashlib.sha256((ROOT / rel).read_bytes()).hexdigest() != digest:
            raise ValueError(f"Radar artwork or license did not match the pinned release bytes: {rel}")
    return expected


def pack(dest, exe, baseline_launcher=None, include_candidate_maps=False):
    sources = collect(include_candidate_maps)
    saved_launch_sources = {}
    if baseline_launcher:
        prefix = "Bobby-Scout-Beta/launcher/"
        with ZipFile(baseline_launcher) as prior:
            launcher = prior.read("Bobby-Scout-Beta/Start Bobby Scout.exe")
            for name in prior.namelist():
                if not name.startswith(prefix):
                    continue
                basename = name.removeprefix(prefix)
                if (not basename or "/" in basename or "\\" in basename or basename.startswith(".")
                        or Path(basename).suffix not in TREE["launcher"]):
                    continue
                if prior.getinfo(name).file_size > MAX_SOURCE:
                    raise ValueError("Large launcher source blocked")
                saved_launch_sources["launcher/" + basename] = prior.read(name)
        if not saved_launch_sources:
            raise ValueError("Baseline does not include the source for its launcher")
        sources = {p for p in sources if (ROOT / "launcher") not in p.parents}
    else:
        launcher = exe.read_bytes()
    if not is_pe_x64(launcher):
        raise ValueError("Expected a Windows x64 launcher")
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_symlink() or dest.exists():
        raise ValueError("Choose a new release file; no release is overwritten")
    try:
        with ZipFile(dest, "x", ZIP_DEFLATED) as archive:
            def add(rel, data, executable=False):
                zi = ZipInfo("Bobby-Scout-Beta/" + rel, (2026, 12, 16, 0, 0, 0))
                zi.compress_type = ZIP_DEFLATED
                zi.external_attr = (0o755 if executable else 0o644) << 16
                archive.writestr(zi, data)
            for p in sorted(sources):
                add(p.relative_to(ROOT).as_posix(), p.read_bytes())
            for rel, data in sorted(saved_launch_sources.items()):
                add(rel, data)
            add("Start Bobby Scout.exe", launcher, True)
        with ZipFile(dest) as archive:
            bad = archive.testzip()
            if bad:
                raise ValueError(f"ZIP CRC failed: {bad}")
            assert archive.read("Bobby-Scout-Beta/Start Bobby Scout.exe") == launcher
            print(f"{dest.name}: {len(archive.namelist())} entries")
            print("launcher sha256", hashlib.sha256(launcher).hexdigest())
    except BaseException:
        dest.unlink(missing_ok=True)
        raise


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("zip", type=Path)
    launcher_input = cli.add_mutually_exclusive_group(required=True)
    launcher_input.add_argument("--launcher", type=Path,
                                help="Package this exact verified Windows x64 launcher")
    launcher_input.add_argument("--baseline-launcher", type=Path,
                                help="Retain the executable and matching launcher source from a specific release")
    cli.add_argument("--include-candidate-maps", action="store_true",
                     help="Include tested candidate-map profiles and focused tests")
    args = cli.parse_args()
    pack(args.zip, args.launcher, args.baseline_launcher, args.include_candidate_maps)
