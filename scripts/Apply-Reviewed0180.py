"""Reassemble the exact tested Windows application before stable packaging."""
import hashlib
import io
import json
import sys
import tarfile
from pathlib import Path

approved_digest = "154dfa3b671205fd9a27a7100e83acfbeda02f93418222210ab012bcf882d6ae"
root, payload = (Path(value) for value in sys.argv[1:])
manifest_bytes = (root / "payload.json").read_bytes()


def digest(data):
    return hashlib.sha256(data).hexdigest()


if digest(manifest_bytes) != approved_digest:
    raise SystemExit("Reviewed Windows manifest changed")
manifest = json.loads(manifest_bytes)
if manifest["approvedVersion"] != "0.18.0-beta.2":
    raise SystemExit("Unexpected reviewed Windows version")

overlay = bytearray()
for part in manifest["parts"]:
    data = (root / part["name"]).read_bytes()
    if len(data) != part["bytes"] or digest(data) != part["sha256"]:
        raise SystemExit("A reviewed application part failed verification")
    overlay.extend(data)
if digest(overlay) != manifest["overlaySha256"]:
    raise SystemExit("Reviewed application overlay differs")

with tarfile.open(fileobj=io.BytesIO(overlay), mode="r:gz") as archive:
    members = archive.getmembers()
    if sorted(member.name for member in members) != manifest["overlayFiles"]:
        raise SystemExit("Unexpected reviewed application files")
    for member in members:
        expected = manifest["files"][member.name]
        if not member.isfile() or member.size != expected["bytes"]:
            raise SystemExit("Invalid reviewed application member")
        data = archive.extractfile(member).read()
        if digest(data) != expected["sha256"]:
            raise SystemExit("Reviewed application member differs")
        (payload / member.name).write_bytes(data)

actual = {path.relative_to(payload).as_posix(): path for path in payload.rglob("*") if path.is_file()}
if set(actual) != set(manifest["files"]):
    raise SystemExit("The Windows runtime file list differs from the reviewed release")
def matches(data, expected):
    return len(data) == expected["bytes"] and digest(data) == expected["sha256"]


different = []
for name, file in actual.items():
    expected = manifest["files"][name]
    data = file.read_bytes()
    if matches(data, expected):
        continue
    # Git checkout may convert line endings in bundled license texts.
    if name.startswith("licenses/") and name.endswith(".txt"):
        lf = data.replace(b"\r\n", b"\n")
        restored = next((item for item in (lf, lf.replace(b"\n", b"\r\n")) if matches(item, expected)), None)
        if restored is not None:
            file.write_bytes(restored)
            continue
    different.append(name)
if different:
    raise SystemExit("The reviewed Windows files differ: " + ", ".join(sorted(different)))
print(f"Verified the exact {len(actual)} Windows application files")
