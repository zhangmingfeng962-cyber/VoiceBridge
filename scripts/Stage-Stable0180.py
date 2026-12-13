"""Stage integrity-pinned public release assets for the existing ECS."""
import base64
import concurrent.futures
import gzip
import hashlib
import json
import os
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

repo = os.environ["GITHUB_REPOSITORY"]
token = os.environ["GH_TOKEN"]
commit = os.environ["GITHUB_SHA"]
source_commit = os.environ["APP_SOURCE_COMMIT"]
branch = "voicebridge-0.18.0-release"
version = "0.18.0"
approved_payload = "d7052c3b2fcde0f2a94e0731e6ea419e15b0a06be6b568dd5bb18207248697a4"
reviewed_preview = "b8aa23da608a24f601b59e40843e8f841c9490a1"
if repo != "zhangmingfeng962-cyber/VoiceBridge" or os.environ["GITHUB_REF"] != "refs/heads/" + branch:
    raise SystemExit("Expected the approved release branch")


def api(method, route, body=None):
    request = urllib.request.Request(
        "https://api.github.com/repos/" + repo + "/" + route,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "VoiceBridge-release",
        },
    )
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError):
            if attempt == 4:
                raise
            time.sleep(2 ** attempt)


def digest(data):
    return hashlib.sha256(data).hexdigest()


folder = Path("artifacts/installer")
build = json.loads((folder / "build-manifest.json").read_bytes())
if (build["version"], build["channel"], build["packageId"], build["sourceCommit"], build["payloadSha256"]) != (
    version, "Stable", "VoiceBridge.Desktop", commit, approved_payload
):
    raise SystemExit("Stable build does not use the reviewed Windows payload")
files = {name: folder / name for name in (
    "VoiceBridgeSetup.exe",
    "VoiceBridge.Desktop-0.18.0-win-x64-full.nupkg",
    "VoiceBridge.Desktop-0.18.0-win-x64-delta.nupkg",
    "releases.win-x64.json",
    "build-manifest.json",
    "install-smoke.json",
    "delta-verification.json",
)}
source_zip = Path("artifacts/source/VoiceBridge-v0.18.0-source.zip")
files[source_zip.name] = source_zip
metadata = {
    name: {"bytes": file.stat().st_size, "sha256": digest(file.read_bytes())}
    for name, file in files.items()
}
archive = Path("artifacts/public-release.tar.gz")
with archive.open("wb") as output, gzip.GzipFile(fileobj=output, mode="wb", mtime=0, compresslevel=2) as compressed:
    with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT) as tar:
        for name, file in files.items():
            item = tarfile.TarInfo(name)
            item.size = metadata[name]["bytes"]
            item.mode = 0o644
            with file.open("rb") as source:
                tar.addfile(item, source)
packed = archive.read_bytes()
if len(packed) > 190_000_000:
    raise SystemExit("Stable archive exceeds the deployment limit")


def upload(piece):
    blob = api("POST", "git/blobs", {"encoding": "base64", "content": base64.b64encode(piece).decode()})
    return {"blob": blob["sha"], "bytes": len(piece), "sha256": digest(piece)}


chunk_size = 12 * 1024 * 1024
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as workers:
    chunks = list(workers.map(upload, (packed[index:index + chunk_size] for index in range(0, len(packed), chunk_size))))
relay = upload(base64.b64decode(Path("artifacts/offline-relay/source.b64").read_text()))
manifest = {
    "version": version,
    "sourceCommit": source_commit,
    "publishCommit": commit,
    "previewSource": reviewed_preview,
    "approvedPayloadSha256": approved_payload,
    "encoding": "tar-gzip-chunks-v1",
    "bytes": len(packed),
    "sha256": digest(packed),
    "chunks": chunks,
    "relay": relay,
    "files": metadata,
    "feedBase64": base64.b64encode(files["releases.win-x64.json"].read_bytes()).decode(),
}
if api("GET", "git/ref/heads/" + branch)["object"]["sha"] != commit:
    raise SystemExit("The release branch changed during validation")
tree = api("POST", "git/trees", {"base_tree": commit, "tree": [
    {"path": "deployment/release-transfer-0.18.0.json", "mode": "100644", "type": "blob", "content": json.dumps(manifest, indent=2)},
    {"path": "deployment/relay-0.18.0-source.gz", "mode": "100644", "type": "blob", "sha": relay["blob"]},
]})
staged = api("POST", "git/commits", {
    "message": "Stage verified VoiceBridge 0.18.0 release files [skip ci]",
    "tree": tree["sha"],
    "parents": [commit],
})
api("PATCH", "git/refs/heads/" + branch, {"sha": staged["sha"], "force": False})
print(json.dumps({"transferCommit": staged["sha"], "sourceCommit": source_commit, "chunks": len(chunks), "bytes": len(packed)}))
