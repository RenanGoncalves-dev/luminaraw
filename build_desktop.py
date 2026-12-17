#!/usr/bin/env python3
import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
PACKAGE_JSON = ROOT_DIR / "package.json"
TAURI_CONF = ROOT_DIR / "src-tauri" / "tauri.conf.json"
CARGO_TOML = ROOT_DIR / "src-tauri" / "Cargo.toml"
RELEASES_DIR = ROOT_DIR / "releases"


def run(cmd: list[str], env: dict[str, str] | None = None) -> None:
    print(f"+ {' '.join(cmd)}", flush=True)
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    subprocess.run(cmd, cwd=ROOT_DIR, env=merged_env, check=True)


def get_package_version() -> str:
    data = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
    version = str(data.get("version", "1.0.0")).strip().lstrip("v")
    return version


def sync_tauri_version(version: str) -> None:
    conf = json.loads(TAURI_CONF.read_text(encoding="utf-8"))
    if conf.get("version") != version:
        conf["version"] = version
        TAURI_CONF.write_text(
            json.dumps(conf, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

    cargo_text = CARGO_TOML.read_text(encoding="utf-8")
    updated_cargo = re.sub(
        r'(?m)^version\s*=\s*"[^"]+"',
        f'version = "{version}"',
        cargo_text,
        count=1,
    )
    if updated_cargo != cargo_text:
        CARGO_TOML.write_text(updated_cargo, encoding="utf-8")


def collect_artifacts(bundle_root: Path, extensions: tuple[str, ...]) -> list[Path]:
    found: list[Path] = []
    if not bundle_root.exists():
        return found
    for path in bundle_root.rglob("*"):
        if path.is_file() and path.suffix.lower() in extensions:
            found.append(path)
    return sorted(found, key=lambda p: p.stat().st_mtime, reverse=True)


def build_target(target: str, version: str) -> list[Path]:
    RELEASES_DIR.mkdir(parents=True, exist_ok=True)
    outputs: list[Path] = []
    system_os = platform.system().lower()

    if target == "appimage":
        if system_os != "linux":
            raise RuntimeError("AppImage só pode ser compilado em ambiente Linux.")
        run(
            ["npx", "tauri", "build", "--bundles", "appimage"],
            env={
                "APPIMAGE_EXTRACT_AND_RUN": "1",
                "NO_STRIP": "true",
            },
        )
        bundle_dir = ROOT_DIR / "src-tauri" / "target" / "release" / "bundle" / "appimage"
        artifacts = collect_artifacts(bundle_dir, (".appimage",))
        if not artifacts:
            raise FileNotFoundError(f"Nenhum .AppImage encontrado em {bundle_dir}")
        dest = RELEASES_DIR / f"PhotoFlow-v{version}.AppImage"
        shutil.copy2(artifacts[0], dest)
        dest.chmod(0o755)
        outputs.append(dest)

    elif target == "exe":
        if system_os == "windows":
            run(["npx", "tauri", "build", "--bundles", "nsis"])
            bundle_dir = ROOT_DIR / "src-tauri" / "target" / "release" / "bundle" / "nsis"
        else:
            if shutil.which("cargo-xwin"):
                run(
                    [
                        "npx",
                        "tauri",
                        "build",
                        "--runner",
                        "cargo-xwin",
                        "--target",
                        "x86_64-pc-windows-msvc",
                        "--bundles",
                        "nsis",
                    ]
                )
                bundle_dir = (
                    ROOT_DIR
                    / "src-tauri"
                    / "target"
                    / "x86_64-pc-windows-msvc"
                    / "release"
                    / "bundle"
                    / "nsis"
                )
            elif shutil.which("x86_64-w64-mingw32-gcc"):
                run(
                    [
                        "npx",
                        "tauri",
                        "build",
                        "--target",
                        "x86_64-pc-windows-gnu",
                        "--bundles",
                        "nsis",
                    ]
                )
                bundle_dir = (
                    ROOT_DIR
                    / "src-tauri"
                    / "target"
                    / "x86_64-pc-windows-gnu"
                    / "release"
                    / "bundle"
                    / "nsis"
                )
            else:
                raise RuntimeError(
                    "Para gerar .exe a partir do Linux, instale 'cargo-xwin' ou execute este script no Windows."
                )

        artifacts = collect_artifacts(bundle_dir, (".exe",))
        if not artifacts:
            raise FileNotFoundError(f"Nenhum .exe encontrado em {bundle_dir}")
        dest = RELEASES_DIR / f"PhotoFlow-v{version}-setup.exe"
        shutil.copy2(artifacts[0], dest)
        outputs.append(dest)

    return outputs


def main() -> int:
    default_target = "exe" if platform.system().lower() == "windows" else "appimage"
    parser = argparse.ArgumentParser(
        description="Compila o PhotoFlow Desktop (AppImage / EXE) sempre na versão mais recente."
    )
    parser.add_argument(
        "--target",
        choices=["appimage", "exe", "all"],
        default=default_target,
        help="Formato de saída (padrão: appimage no Linux, exe no Windows).",
    )
    parser.add_argument(
        "--bump",
        action="store_true",
        help="Incrementa a versão patch no package.json antes de compilar.",
    )
    parser.add_argument(
        "--icon",
        type=str,
        default=None,
        help="Caminho de imagem PNG quadrada para atualizar os ícones do Tauri antes do build.",
    )
    args = parser.parse_args()

    if args.bump:
        run(["npm", "version", "patch", "--no-git-tag-version"])

    version = get_package_version()
    sync_tauri_version(version)
    print(f"Versão sincronizada: v{version}", flush=True)

    if args.icon:
        run(["npx", "tauri", "icon", args.icon])

    targets = ["appimage", "exe"] if args.target == "all" else [args.target]
    built: list[Path] = []
    for t in targets:
        built.extend(build_target(t, version))

    for out in built:
        size_mb = out.stat().st_size / (1024 * 1024)
        print(f"Artefato pronto: {out} ({size_mb:.1f} MB)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
