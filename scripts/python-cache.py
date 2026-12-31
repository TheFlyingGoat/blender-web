"""Build a checked-hash bytecode overlay for bundled CPython 3.13, without running Blender scripts."""
import importlib.util
import os
from pathlib import Path
import py_compile
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"


def build():
    if sys.version_info[:2] != (3, 13):
        raise SystemExit("Use CPython 3.13 to match Blender's interpreter")
    modules = set((ROOT / "scripts/startup-modules.txt").read_text().splitlines())
    with TemporaryDirectory(dir=DIST) as directory:
        work = Path(directory)
        source = work / "source.py"
        bytecode = work / "out.pyc"
        archive = work / "python-startup.tar"
        with (work / "assets.zst").open("wb") as compressed:
            for part in sorted(DIST.glob("assets.tar.zst.[0-9][0-9]")):
                compressed.write(part.read_bytes())
        with subprocess.Popen(["zstd", "-dc", work / "assets.zst"], stdout=subprocess.PIPE) as decoder:
            with tarfile.open(fileobj=decoder.stdout, mode="r|") as files, tarfile.open(archive, "w") as cache:
                for entry in files:
                    if not entry.isfile() or entry.name not in modules:
                        continue
                    modules.remove(entry.name)
                    source.write_bytes(files.extractfile(entry).read())
                    py_compile.compile(str(source), cfile=str(bytecode), dfile="/assets/"+entry.name,
                                       doraise=True, optimize=0,
                                       invalidation_mode=py_compile.PycInvalidationMode.CHECKED_HASH)
                    name = importlib.util.cache_from_source(entry.name, optimization="")
                    info = tarfile.TarInfo(name)
                    info.size = bytecode.stat().st_size
                    with bytecode.open("rb") as data:
                        cache.addfile(info, data)
            decoder.stdout.read()
            if decoder.wait():
                raise RuntimeError("Cannot read the compressed assets")
        if modules:
            raise RuntimeError(f"Bundled modules missing: {sorted(modules)}")
        os.replace(archive, DIST / archive.name)


if __name__ == "__main__":
    build()
