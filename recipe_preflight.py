#!/usr/bin/env python3
"""Read-only Hugo recipe bundle check. Exit 0 clean, 1 findings, 2 bad input."""
import argparse
import re
import sys
from pathlib import Path

SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", nargs="?", default=".", type=Path)
    args = parser.parse_args()
    rel = Path("content/recipes")
    try:
        entries = sorted((args.repo / rel).iterdir())
        names = {entry.name for entry in entries}
        findings, bundles = [], 0
        for entry in entries:
            name = entry.name
            if name.startswith(".") or name == "_index.md":
                continue
            if entry.is_symlink():
                findings.append((name, "symlink; inspect manually"))
            elif entry.is_dir():
                if not SLUG.fullmatch(name):
                    findings.append((name, "use a lowercase kebab-case bundle folder"))
                index = entry / "index.md"
                if index.is_symlink() or not index.is_file():
                    findings.append((name, "expected a regular index.md in the bundle"))
                else:
                    bundles += 1
            elif entry.suffix.lower() == ".md":
                stem = entry.stem
                if name == "index.md":
                    detail = "section landing page should be _index.md"
                elif not SLUG.fullmatch(stem):
                    detail = "loose recipe; choose a lowercase kebab-case <slug>/index.md"
                elif stem in names:
                    detail = f"loose recipe collides with {stem}/; reconcile manually"
                else:
                    detail = f"loose recipe; move to {stem}/index.md after checking the published URL"
                findings.append((name, detail))
    except OSError as exc:
        print(f"Cannot inspect recipe tree: {exc}", file=sys.stderr)
        return 2
    for name, detail in findings:
        print(f"{(rel / name).as_posix()}: {detail}")
    print(f"{bundles} bundle(s), {len(findings)} finding(s)")
    return int(bool(findings))


if __name__ == "__main__":
    sys.exit(main())
