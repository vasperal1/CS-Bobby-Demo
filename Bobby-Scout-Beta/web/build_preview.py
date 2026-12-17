"""Bundle the offline preview into one portable HTML file."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent


def main():
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "Bobby-Scout-Preview.html"
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    if re.search(r"</style", css, re.I):
        raise ValueError("CSS contains literal closing style markup")
    html, styles = re.subn(r'<link rel="stylesheet" href="styles\.css">', lambda _: f"<style>{css}</style>", html)
    scripts = ("sample.js", "library.js", "setpos-radar.js", "radar-diagnostics.js", "viewer.js", "prep-brief.js", "first-kill.js", "opening-conversion.js", "flash-impact.js", "opening-loadout.js", "paired-evidence.js", "trade-replay.js", "trade-story.js", "app.js")
    bundle = []
    for name in scripts:
        blob = (ROOT / name).read_text(encoding="utf-8")
        if re.search(r"</script", blob, re.I):
            raise ValueError(f"{name} contains literal closing script markup")
        html, changed = re.subn(rf'<script src="{re.escape(name)}"(?: defer)?></script>\s*', "", html)
        if changed != 1:
            raise ValueError(f"Expected exactly one source reference for {name}")
        bundle.append(f"<script>\n{blob}\n</script>")
    if styles != 1 or html.count("</body>") != 1:
        raise ValueError("Unexpected document structure")
    html = html.replace("</body>", "\n".join(bundle) + "\n</body>")
    output.write_text(html, encoding="utf-8")
    print(output)


if __name__ == "__main__":
    main()
