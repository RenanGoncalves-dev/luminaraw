#!/usr/bin/env python3
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RELEASES_DIR = ROOT / "releases"


def run(cmd: str, cwd: Path = ROOT) -> None:
    print(f"\n>>> {cmd}")
    result = subprocess.run(cmd, shell=True, cwd=cwd, text=True)
    if result.returncode != 0:
        sys.exit(result.returncode)


def bump_version() -> str:
    pkg_path = ROOT / "package.json"
    pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
    major, minor, patch = map(int, pkg["version"].split("."))
    new_version = f"{major}.{minor}.{patch + 1}"
    pkg["version"] = new_version
    pkg_path.write_text(json.dumps(pkg, indent=2) + "\n", encoding="utf-8")

    tauri_conf = ROOT / "src-tauri" / "tauri.conf.json"
    if tauri_conf.exists():
        conf = json.loads(tauri_conf.read_text(encoding="utf-8"))
        conf["version"] = new_version
        tauri_conf.write_text(json.dumps(conf, indent=2) + "\n", encoding="utf-8")

    gradle_path = ROOT / "android" / "app" / "build.gradle"
    if gradle_path.exists():
        gradle = gradle_path.read_text(encoding="utf-8")
        gradle = re.sub(r'versionName\s+"[^"]+"', f'versionName "{new_version}"', gradle)
        code_match = re.search(r"versionCode\s+(\d+)", gradle)
        if code_match:
            next_code = int(code_match.group(1)) + 1
            gradle = re.sub(r"versionCode\s+\d+", f"versionCode {next_code}", gradle)
        gradle_path.write_text(gradle, encoding="utf-8")

    return new_version


def main():
    version = bump_version()
    tag = f"v{version}"
    RELEASES_DIR.mkdir(exist_ok=True)

    run("npm run build")
    run("npx cap sync android")
    run("./gradlew assembleDebug", cwd=ROOT / "android")

    apk_src = ROOT / "android" / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
    apk_dest = RELEASES_DIR / f"LuminaRaw-{tag}-android.apk"
    shutil.copy2(apk_src, apk_dest)

    assets = [str(apk_dest)]
    if (ROOT / "src-tauri").exists() and shutil.which("npx"):
        res = subprocess.run("npx tauri build --bundles appimage", shell=True, cwd=ROOT)
        if res.returncode == 0:
            appimages = list((ROOT / "src-tauri" / "target" / "release" / "bundle" / "appimage").glob("*.AppImage"))
            if appimages:
                linux_dest = RELEASES_DIR / f"LuminaRaw-{tag}-linux-x86_64.AppImage"
                shutil.copy2(appimages[0], linux_dest)
                assets.append(str(linux_dest))

    run("git add -A")
    run(f'git commit -m "chore(release): {tag}"')
    run(f"git tag {tag}")
    run("git pull --rebase origin main")
    run("git push origin main --tags")

    files_arg = " ".join(f'"{a}"' for a in assets)
    run(f'gh release create "{tag}" {files_arg} --title "LuminaRaw {tag}" --generate-notes')
    print(f"\nRelease {tag} publicada com sucesso!")


if __name__ == "__main__":
    main()
