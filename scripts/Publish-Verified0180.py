"""Publish the prepared draft only after the official site serves the verified build."""
import base64
import hashlib
import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

version = "0.18.0"
repo = os.environ["GITHUB_REPOSITORY"]
site = "https://voicebridge-room.cn"
tag = "v" + version
if repo != "zhangmingfeng962-cyber/VoiceBridge" or os.environ["GITHUB_REF"] != "refs/heads/voicebridge-0.18.0-release":
    raise SystemExit("The approved release branch is required")
manifest = json.loads(Path("deployment/release-transfer-0.18.0.json").read_bytes())
if manifest["version"] != version or manifest["publishCommit"] != os.environ["GITHUB_SHA"]:
    raise SystemExit("The staged manifest belongs to a different build")
files = manifest["files"]
public_key = Path("src/VoiceBridge.App/Assets/update-public.pem").resolve()
root = Path("artifacts/finalized")
root.mkdir(parents=True, exist_ok=True)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read(path, limit):
    request = urllib.request.Request(site + path, headers={"User-Agent": "VoiceBridge-release-check"})
    with urllib.request.urlopen(request, timeout=8) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Unexpected size from the official site")
    return data


def gh(*args, stdout=None):
    return subprocess.run(["gh", *args], check=True, stdout=stdout)


for attempt in range(170):
    try:
        health = json.loads(read("/health", 65536))
        if (health["release"], health["channel"], health.get("chatVersion"), health.get("maxAttachmentBytes")) != (
            version, "stable", 2, 25 * 1024 * 1024
        ) or not health["ready"] or not health["authRequired"]:
            raise ValueError("Release is not live")
        feed = read("/updates/releases.win-x64.json", 65536)
        if digest(feed) != files["releases.win-x64.json"]["sha256"]:
            raise ValueError("Update feed does not match the verified build")
        signature = read("/updates/releases.win-x64.json.sig", 512).strip()
        (root / "feed.json").write_bytes(feed)
        (root / "signature.der").write_bytes(base64.b64decode(signature, validate=True))
        subprocess.run([
            "openssl", "dgst", "-sha256", "-verify", str(public_key), "-signature",
            str(root / "signature.der"), str(root / "feed.json"),
        ], check=True, capture_output=True)
        checksums = read("/downloads/SHA256SUMS-0.18.0.txt", 65536).decode()
        if files["VoiceBridgeSetup.exe"]["sha256"] + "  VoiceBridgeSetup.exe" not in checksums.splitlines():
            raise ValueError("Official installer checksum differs")
        break
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError):
        time.sleep(5)
else:
    raise SystemExit("The official site did not verify in time. The GitHub draft is preserved.")

with (root / "releases.json").open("wb") as output:
    gh("api", "-X", "GET", f"repos/{repo}/releases", "--paginate", "--slurp", "-f", "per_page=30", stdout=output)
releases = [release for page in json.loads((root / "releases.json").read_bytes()) for release in page if release["tag_name"] == tag]
if len(releases) != 1:
    raise SystemExit("Expected one prepared release")
release = releases[0]
if release["prerelease"] or release["target_commitish"] != manifest["sourceCommit"]:
    raise SystemExit("Unexpected target for the GitHub release")
assets = {asset["name"]: asset for asset in release["assets"]}
for name, expected in files.items():
    asset = assets.get(name, {})
    if asset.get("size") != expected["bytes"] or asset.get("digest") != "sha256:" + expected["sha256"]:
        raise SystemExit(f"A release asset differs: {name}")

signature_path = root / "releases.win-x64.json.sig"
checksum_path = root / "SHA256SUMS.txt"
signature_path.write_bytes(signature)
lines = [f"{expected['sha256']}  {name}\n" for name, expected in sorted(files.items())]
lines.append(f"{digest(signature)}  {signature_path.name}\n")
checksum_path.write_bytes("".join(lines).encode("ascii"))
if release["draft"]:
    gh("release", "upload", tag, str(signature_path), str(checksum_path), "--repo", repo, "--clobber")
    gh("release", "edit", tag, "--repo", repo, "--draft=false", "--latest")
else:
    for asset in (signature_path, checksum_path):
        if assets.get(asset.name, {}).get("digest") != "sha256:" + digest(asset.read_bytes()):
            raise SystemExit("An already published verification file differs")
print("GITHUB_0180_PUBLISHED_WITH_LIVE_SIGNATURE")
