"""Create and verify a private, stopped workplace data copy on a single-writer installation."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import uuid

MANIFEST = "workplace-backup.json"


def digest(path):
    with path.open("rb") as stream:
        checksum = hashlib.sha256()
        for block in iter(lambda: stream.read(1048576), b""):
            checksum.update(block)
        return checksum.hexdigest()


def inventory(root, names):
    result = {}
    for name in sorted(names):
        path = root / name
        if path.is_symlink():
            raise ValueError(f"Symbolic link is outside the backup format: {name}")
        if path.is_dir():
            result[name] = None
            result.update(inventory(root, [str(p.relative_to(root)) for p in path.iterdir()]))
        elif path.is_file():
            result[name] = digest(path)
        else:
            raise ValueError(f"Missing or unsupported backup entry: {name}")
    return result


def copy_files(src, dst, entries):
    for name, checksum in entries.items():
        target = dst / name
        if checksum is None:
            target.mkdir(parents=True, exist_ok=True)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src / name, target)
            if digest(target) != checksum:
                raise ValueError(f"Source changed while copying: {name}")


def paths(args):
    src = args.source.resolve(strict=True)
    dst = args.target.parent.resolve(strict=True) / args.target.name
    if dst == src or src in dst.parents or dst in src.parents:
        raise ValueError("Use non-overlapping source and destination directories")
    return src, dst


def backup(args):
    src, dst = paths(args)
    home = src / "home"
    if home.is_symlink() or not home.is_dir():
        raise ValueError("Expected a local home directory")
    lock = home / ".workplace-identity.lock"
    lock.mkdir()
    try:
        names = ["accounts.json", "group.json", "objects", "home/workplace.sqlite", "home/storages"]
        names.extend("home/" + p.name for p in home.glob("workplace*") if p.name != "workplace.sqlite")
        names.extend(n for n in ("worker.json", "s3.json") if (src / n).exists())
        entries = inventory(src, names)
        dst.mkdir(mode=0o700)
        copy_files(src, dst, entries)
        if inventory(src, names) != entries:
            raise ValueError("Data changed before backup completion")
        manifest = dst / MANIFEST
        manifest.write_text(json.dumps({"version": 1, "entries": entries}, sort_keys=True))
        print(digest(manifest))
    finally:
        lock.rmdir()


def restore(args):
    src, dst = paths(args)
    manifest = src / MANIFEST
    if manifest.is_symlink() or digest(manifest) != args.sha256:
        raise ValueError("Backup checksum mismatch")
    metadata = json.loads(manifest.read_text())
    if metadata["version"] != 1:
        raise ValueError("Unsupported backup version")
    actual = inventory(src, [p.name for p in src.iterdir() if p.name != MANIFEST])
    # home is an implicit parent for selected data files, never an application profile.
    actual.pop("home", None)
    if actual != metadata["entries"]:
        raise ValueError("Backup content differs from the verified manifest")
    if not args.baseline.is_absolute() or not args.baseline.is_file():
        raise ValueError("Use a separately supplied absolute path to a frozen source baseline")
    mapping = json.loads((src / "group.json").read_text())
    if args.controller not in mapping["administrators"]:
        raise ValueError("Choose a configured headquarters administrator")
    dst.mkdir(mode=0o700)
    # Hold the writer fence until the restored deployment requires a fresh pilot.
    (dst / "home").mkdir()
    fence = dst / "home/.workplace-identity.lock"
    fence.mkdir()
    copy_files(src, dst, actual)
    mapping["migration"] = {"controller": args.controller, "baselineFile": str(args.baseline), "deployment": str(uuid.uuid4()), "baselineSha256": digest(args.baseline)}
    (dst / "group.json").write_text(json.dumps(mapping, ensure_ascii=False))
    (dst / "home/workplace-rollout-guard.json").write_text(json.dumps(mapping["migration"]["deployment"]))
    fence.rmdir()
    print("Restored with employee admission closed")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="operation", required=True)
    for operation in ("backup", "restore"):
        command = commands.add_parser(operation)
        command.add_argument("source", type=Path)
        command.add_argument("target", type=Path)
        if operation == "restore":
            command.add_argument("--sha256", required=True)
            command.add_argument("--baseline", required=True, type=Path)
            command.add_argument("--controller", required=True)
    arguments = parser.parse_args()
    try:
        (backup if arguments.operation == "backup" else restore)(arguments)
    except (OSError, ValueError, KeyError) as error:
        sys.exit(str(error))
