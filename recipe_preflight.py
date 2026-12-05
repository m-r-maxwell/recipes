#!/usr/bin/env python3
"""Read-only Hugo recipe bundle check. Exit 0 clean, 1 findings, 2 bad input."""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


class GitError(Exception):
    pass


def git(repo, *args, check=True):
    result = subprocess.run(
        ["git", "-C", str(repo), *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if check and result.returncode:
        detail = os.fsdecode(result.stderr).strip() or "command failed"
        raise GitError(f"git {args[0]}: {detail}")
    return result


def changed_entries(repo, recipe_dir, base):
    root = git(repo, "rev-parse", "--show-toplevel").stdout.rstrip(b"\n")
    if Path(os.fsdecode(root)).resolve() != repo.resolve():
        raise GitError("pass the root of the recipes Git checkout")

    if base is None:
        remote = git(repo, "rev-parse", "--verify", "-q", "refs/remotes/origin/main",
                     check=False)
        if remote.returncode == 0:
            base = git(repo, "merge-base", "HEAD", "refs/remotes/origin/main").stdout.decode().strip()
        else:
            base = "HEAD"

    commit = git(repo, "rev-parse", "--verify", "--end-of-options",
                 base + "^{commit}").stdout.decode().strip()
    prefix = recipe_dir.as_posix() + "/"
    tracked = git(repo, "diff", "--name-only", "-z", "--no-renames", "--no-ext-diff",
                  commit, "--", prefix).stdout
    untracked = git(repo, "ls-files", "--others", "--exclude-standard", "-z",
                    "--", prefix).stdout
    return {
        path[len(prefix):].split("/", 1)[0]
        for path in (os.fsdecode(raw) for raw in (tracked + untracked).split(b"\0"))
        if path.startswith(prefix)
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", nargs="?", default=".", type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--all", action="store_true", help="audit every recipe")
    modes.add_argument(
        "--base", metavar="REF",
        help="compare against REF (default: merge base with local origin/main, or HEAD)",
    )
    args = parser.parse_args()
    rel = Path("content/recipes")
    try:
        entries = sorted((args.repo / rel).iterdir())
        names = {entry.name for entry in entries}
        selected = None if args.all else changed_entries(args.repo, rel, args.base)
        findings, bundles = [], 0
        for entry in entries:
            name = entry.name
            if (selected is not None and name not in selected) or name.startswith(".") or name == "_index.md":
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
    except (OSError, GitError) as exc:
        print(f"Cannot inspect recipe tree: {exc}", file=sys.stderr)
        return 2
    for name, detail in findings:
        print(f"{(rel / name).as_posix()}: {detail}")
    scope = "all recipes" if args.all else "changed recipes"
    print(f"{scope}: {bundles} bundle(s), {len(findings)} finding(s)")
    return int(bool(findings))


if __name__ == "__main__":
    sys.exit(main())
