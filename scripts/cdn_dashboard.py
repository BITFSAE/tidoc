"""生成独立离线看板。直接运行 python scripts/cdn_dashboard.py --help。"""
import argparse
import gzip
import json
import random
import re
import subprocess
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from build_manifest import NAME_RE

HOST = "img.bitfsae.com"
CST = timezone(timedelta(hours=8))
HOME = Path.home() / ".tidoc-cdn"
KINDS = ("安装包", "核心更新", "打印导出", "OCR", "检查更新")


def classify(path):
    path = path.partition("?")[0]
    if path in ("/tidoc/manifest.json", "/tidoc/manifest-beta.json"):
        return "检查更新", "—", "测试版" if "beta" in path else "正式版"
    match = NAME_RE.fullmatch(path.split("/")[-1])
    if not match:
        return
    component, platform, version, suffix = match.groups()
    if not path.startswith(f"/tidoc/{component}/{platform}/"):
        return
    kind = {"print": "打印导出", "ocr": "OCR"}.get(component)
    return kind or ("核心更新" if suffix.endswith(".zip") else "安装包"), platform, version


def events(paths, stats):
    for path in sorted(set(paths)):
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", encoding="utf8", errors="replace") as stream:
            for line in stream:
                if "/tidoc/" not in line:
                    continue
                try:
                    fields = line.split(None, 9)
                    if len(fields[0]) == 14 and fields[0].isdigit():
                        stamp = datetime.strptime(fields[0], "%Y%m%d%H%M%S")
                        _, ip, host, url, size, _, _, status, tail = line.split(None, 8)
                    else:
                        date, time, ip, host, url, size, _, _, status, tail = fields
                        stamp = datetime.fromisoformat(date.strip("[") + " " + time.rstrip("]"))
                    if host.strip('"') != HOST:
                        continue
                    parts = tail.rsplit(None, 4)
                    method = parts[-4 if parts[-1].isdigit() else -3].strip('"')
                    if method != "GET":
                        if method not in ("HEAD", "OPTIONS", "POST", "PUT", "DELETE"):
                            stats["skipped"] += 1
                        continue
                    asset = classify(url.strip('"'))
                    if asset:
                        yield stamp, ip, asset, int(status), int(size)
                    else:
                        stats["unknown"] += 1
                except (ValueError, IndexError):
                    stats["skipped"] += 1


def summarize(rows):
    counts = Counter()
    archives = defaultdict(list)
    downloads, checks = set(), set()
    for stamp, ip, asset, status, size in rows:
        kind = asset[0]
        counts["bytes"] += size
        if kind == "检查更新":
            counts[kind] += 1
            checks.add(ip)
            continue
        counts["requests"] += 1
        if status >= 400:
            counts["errors"] += 1
        if status in (200, 206):
            archives[ip, asset].append(stamp)
            if kind == "安装包":
                downloads.add(ip)
    ranking = Counter()
    for (_, asset), times in archives.items():
        times.sort()
        n = 1 + sum(b - a > timedelta(minutes=30) for a, b in zip(times, times[1:]))
        counts[asset[0]] += n
        ranking[asset] += n
    return dict(counts, ips=len(downloads), active=len(checks),
                ranking=[[*key, n] for key, n in ranking.most_common()])


def report(rows):
    days = defaultdict(list)
    for row in rows:
        days[row[0].date()].append(row)
    if not days:
        raise ValueError("未找到匹配的 GET 请求，请检查域名、日志格式和日期。")
    result = {}
    for period in ("日", "周", "月"):
        groups = defaultdict(list)
        for day in sorted(days):
            start = {"日": day, "周": day - timedelta(days=day.weekday()),
                     "月": day.replace(day=1)}[period]
            groups[start.isoformat()].extend(days[day])
        result[period] = {key: summarize(group) for key, group in groups.items()}
    result["全部"] = summarize(row for group in days.values() for row in group)
    return result


def fetch(days, directory):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    end = datetime.now(CST).replace(microsecond=0)
    for offset in range(days):
        start = end - timedelta(days=1)
        for area in ("mainland", "overseas"):
            command = ["tccli", "cdn", "DescribeCdnDomainLogs", "--Domain", HOST,
                       "--StartTime", str(start.replace(tzinfo=None)),
                       "--EndTime", str(end.replace(tzinfo=None)), "--Area", area,
                       "--output", "json"]
            response = json.loads(subprocess.check_output(command))
            for item in response.get("Response", response)["DomainLogs"]:
                url = urlsplit(item["LogPath"])
                name = url.path.split("/")[-1]
                if url.scheme not in ("http", "https") or not re.fullmatch(r"[\w.-]+\.gz", name):
                    raise ValueError("日志下载地址格式异常")
                target = directory / f"{area}-{name}"
                tmp = target.with_suffix(".part")
                try:
                    urllib.request.urlretrieve(url._replace(scheme="https").geturl(), tmp)
                    with gzip.open(tmp) as stream:
                        while stream.read(1024 * 1024):
                            pass
                    tmp.replace(target)
                finally:
                    tmp.unlink(missing_ok=True)
        end = start


def demo():
    rng = random.Random(42)
    for i in range(28):
        day = datetime(2026, 12, 1) + timedelta(days=i)
        for j in range(55 + rng.randrange(50) + (125 if i in (8, 21) else 0)):
            kind = rng.choices(KINDS, [15, 22, 4, 3, 56])[0]
            asset = (kind, rng.choice(["windows", "windows", "macos", "linux"]),
                     f"0.1.{42 + (i >= 8) + (i >= 21)}")
            if kind == "检查更新":
                asset = (kind, "—", "正式版")
            yield day + timedelta(minutes=j), str(rng.randrange(80)), asset, (
                404 if rng.random() < .015 else 200), 1200 if kind == "检查更新" else 25000000


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("logs", nargs="*", type=Path, help="日志文件或目录")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--fetch", type=int, choices=range(1, 31), metavar="天数", help="用 tccli 拉取近 1–30 天日志")
    mode.add_argument("--demo", action="store_true", help="生成模拟看板")
    parser.add_argument("-o", type=Path, help="输出 HTML 路径")
    args = parser.parse_args()
    cache = HOME / "logs"
    stats = Counter()
    try:
        if args.fetch:
            fetch(args.fetch, cache)
        paths = [p for source in args.logs or [cache]
                 for p in (source.rglob("*") if source.is_dir() else [source])
                 if p.is_file() and p.suffix in (".gz", ".log", ".txt")]
        data = report(demo() if args.demo else events(paths, stats))
        output = args.o or HOME / ("demo.html" if args.demo else "index.html")
        output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        html = Path(__file__).with_suffix(".html").read_text(encoding="utf8")
        payload = json.dumps([data, args.demo, stats], ensure_ascii=False).replace("<", r"\u003c")
        output.write_text(html.replace("__DATA__", payload), encoding="utf8")
        print(output.resolve())
    except (OSError, ValueError, EOFError, KeyError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
