"""Measure the release app on a worktree whose HEAD has at least one changed file."""
import argparse
import ctypes
import json
import os
from pathlib import Path
import signal
import statistics
import subprocess
import tempfile
import time

libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
system = ctypes.CDLL("/usr/lib/libSystem.B.dylib")


class Usage(ctypes.Structure):
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [
        (key, ctypes.c_uint64) for key in
        ("user", "system", "pkg", "irq", "pageins", "wired", "resident", "footprint", "start", "exit")
    ]


def footprint(pid):
    usage = Usage()
    if libproc.proc_pid_rusage(pid, 0, ctypes.byref(usage)) != 0:
        raise RuntimeError(f"无法读取进程 {pid} 的内存")
    return usage.footprint / (1024 * 1024)


def sample_memory(pid):
    lines = subprocess.check_output(["ps", "-axo", "pid=,comm="], text=True).splitlines()
    webkit = []
    for line in lines:
        child, name = line.strip().split(None, 1)
        if "/com.apple.WebKit." in name and system.responsibility_get_pid_responsible_for_pid(int(child)) == pid:
            webkit.append(int(child))
    if not webkit:
        raise RuntimeError("未识别到此次启动的 WebKit 进程")
    main = footprint(pid)
    return main, main + sum(footprint(child) for child in webkit)


def run(app, repo):
    with tempfile.TemporaryDirectory() as folder:
        log = Path(folder) / "events.txt"
        log.touch()
        subprocess.run(["open", "-n", "-a", str(app), "--stdout", str(log), "--args", "--benchmark", str(repo)], check=True)
        pid = None
        try:
            deadline = time.monotonic() + 55
            while time.monotonic() < deadline:
                events = {parts[1]: int(parts[2]) for line in log.read_text().splitlines()
                          if len(parts := line.split()) == 3 and parts[0] == "OPENGIT_BENCH" and parts[2].isdigit()}
                pid = events.get("pid")
                if "unavailable" in events:
                    raise RuntimeError("未找到可测量的提交或文件差异")
                if "done" in events and pid:
                    break
                time.sleep(.1)
            else:
                raise RuntimeError("等待桌面首屏或差异超时")
            time.sleep(5)
            samples = []
            for i in range(3):
                if i:
                    time.sleep(1)
                samples.append(sample_memory(pid))
            return {"history_ms": events.get("history"), "diff_ms": events.get("diff"),
                    "history_layout_ms": events["history_ready"], "diff_layout_ms": events["diff_ready"],
                    "main_mib": round(statistics.median(x[0] for x in samples), 1),
                    "app_and_webkit_mib": round(statistics.median(x[1] for x in samples), 1)}
        finally:
            if pid:
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("repo", type=Path)
    parser.add_argument("--runs", type=int, default=3)
    args = parser.parse_args()
    if args.runs < 1 or not args.app.is_dir() or not args.repo.is_dir():
        parser.error("需要有效的 .app、仓库目录和至少一次采样")
    rows = [run(args.app.resolve(), args.repo.resolve()) for _ in range(args.runs)]
    print(json.dumps({"runs": rows, "median": {k: (statistics.median(r[k] for r in rows) if all(r[k] is not None for r in rows) else None) for k in rows[0]}}, ensure_ascii=False))
