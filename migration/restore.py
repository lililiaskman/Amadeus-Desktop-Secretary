"""Run on a fresh clone with Python 3.12. Pass the directory of downloaded release parts."""
import hashlib
from pathlib import Path
import shutil
import sys
import tempfile
import zipfile

here = Path(__file__).resolve().parent
root = here.parent
source = Path(sys.argv[1]).resolve()
check_only = "--check" in sys.argv[2:]
parts = {name: digest for digest, name in (line.split() for line in
         (here / "SHA256SUMS.txt").read_text().splitlines())}
for row in (here / "SHA256SUMS").read_text().splitlines():
    digest, name = row.split()
    whole = hashlib.sha256()
    with tempfile.TemporaryFile(dir=source) as archive:
        for piece in sorted(k for k in parts if k.startswith(name + ".")):
            fragment = hashlib.sha256()
            with (source / piece).open("rb") as stream:
                while chunk := stream.read(4 * 1024 * 1024):
                    fragment.update(chunk)
                    whole.update(chunk)
                    archive.write(chunk)
            if fragment.hexdigest() != parts[piece]:
                raise SystemExit(f"校验失败，请重新下载 {piece}")
        if whole.hexdigest() != digest:
            raise SystemExit(f"合并校验失败 {name}")
        with zipfile.ZipFile(archive) as z:
            if not check_only:
                for entry in z.infolist():
                    dest = (root / entry.filename).resolve()
                    if not dest.is_relative_to(root):
                        raise SystemExit("无效路径")
                    if dest.exists():
                        continue
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with z.open(entry) as src, dest.open("xb") as dst:
                        shutil.copyfileobj(src, dst)
        print(name, "校验通过" if check_only else "已恢复，保留原有文件", flush=True)
