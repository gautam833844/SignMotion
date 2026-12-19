"""Safe archive verification and extraction utilities for model assets."""

from __future__ import annotations

import hashlib
import os
import stat
import zipfile
from pathlib import Path, PurePosixPath


def compute_sha256(file_path: str | Path, chunk_size: int = 1024 * 1024) -> str:
    """Compute lowercase hexadecimal SHA256 digest for a file."""
    digest = hashlib.sha256()
    with open(file_path, "rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def _validate_zip_member(member: zipfile.ZipInfo, target_root: Path) -> Path:
    """Validate that a ZIP member resolves safely inside target_root without symlinks or traversal."""
    # Check POSIX external attribute bits for symlinks (0120000).
    unix_mode = member.external_attr >> 16
    if stat.S_ISLNK(unix_mode):
        raise ValueError(f"Unsafe symlink entry refused in archive: {member.filename!r}")

    normalized = member.filename.replace("\\", "/")
    posix_path = PurePosixPath(normalized)
    if not posix_path.parts:
        raise ValueError(f"Empty archive member path refused: {member.filename!r}")
    if posix_path.is_absolute() or ":" in posix_path.parts[0]:
        raise ValueError(f"Unsafe absolute or drive path refused in archive: {member.filename!r}")
    if ".." in posix_path.parts:
        raise ValueError(f"Unsafe path traversal refused in archive: {member.filename!r}")

    destination = (target_root / Path(*posix_path.parts)).resolve()
    root_resolved = target_root.resolve()
    try:
        destination.relative_to(root_resolved)
    except ValueError as exc:
        raise ValueError(
            f"Archive member escapes target directory: {member.filename!r} -> {destination}"
        ) from exc

    return destination


def safe_extract_zip(archive_path: str | Path, destination_dir: str | Path) -> list[str]:
    """Safely extract regular files and directories from a ZIP archive into destination_dir."""
    archive_path = Path(archive_path)
    target_root = Path(destination_dir).resolve()
    target_root.mkdir(parents=True, exist_ok=True)

    extracted_paths: list[str] = []
    with zipfile.ZipFile(archive_path, "r") as zf:
        for member in zf.infolist():
            dest_path = _validate_zip_member(member, target_root)
            if member.is_dir():
                dest_path.mkdir(parents=True, exist_ok=True)
                continue

            dest_path.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member, "r") as src, open(dest_path, "wb") as dst:
                while chunk := src.read(65536):
                    dst.write(chunk)
            extracted_paths.append(os.path.relpath(dest_path, target_root))

    return extracted_paths
