#!/usr/bin/env python3
"""A second counter, to check the first. OpenAI's Codex wrote it from the shape of the logs alone, without seeing
collector.py or any real log, so that the two aren't wrong in the same way. Never copy a rule from one to the other.
Added later, also from the logs: the reviews Muse Code runs by itself, whose lines look different."""
import argparse
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

FIELDS = (
    "input",
    "cache_read",
    "cache_write_5m",
    "cache_write_1h",
    "output",
    "responses",
)

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
US = 1_000_000


def midnight(day):
    return int(datetime.combine(day, datetime.min.time()).timestamp()) * US


def timestamp(s):
    # Normalize fractional seconds and UTC suffix for Python 3.9.
    s = re.sub(r"\.(\d+)", lambda m: "." + (m[1] + "000000")[:6], s)
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return (dt.astimezone(timezone.utc) - EPOCH) // timedelta(microseconds=1)


def key(value):
    # Retain fingerprints instead of original identifiers.
    return hashlib.blake2b(value.encode("utf-8"), digest_size=20).digest()


def rows(path, markers):
    with path.open("rb") as f:
        for line in f:
            if not any(marker in line for marker in markers):
                continue
            try:
                row = json.loads(line)
            except (ValueError, RecursionError):
                if not line.endswith(b"\n"):
                    break
                raise ValueError("Invalid log record") from None
            if isinstance(row, dict):
                yield row


def files(root, name, start):
    def fail(error):
        raise error

    for folder, _, names in os.walk(root, onerror=fail):
        for filename in names:
            if not filename.endswith(".jsonl") or (name and filename != name):
                continue
            path = Path(folder, filename)
            if path.stat().st_mtime_ns >= start * 1000:
                yield path


def n(u, field):
    value = u.get(field)
    return value if type(value) is int and value >= 0 else 0


def model(value):
    return value if isinstance(value, str) and value else "unknown"


def latest(table, identity, rank, calls):
    if identity not in table or rank >= table[identity][0]:
        table[identity] = (rank, calls)


def totals(records, start, end):
    result = defaultdict(lambda: dict.fromkeys(FIELDS, 0))
    for rank, calls in records:
        if start <= rank[0] < end:
            for name, counts in calls:
                bucket = result[name]
                for field, count in zip(FIELDS, counts + (1,)):
                    bucket[field] += count
    return result


def claude_usage(u):
    split = u.get("cache_creation") or {}
    hour = n(split, "ephemeral_1h_input_tokens")
    short = max(
        n(split, "ephemeral_5m_input_tokens"),
        n(u, "cache_creation_input_tokens") - hour,
    )
    return (
        n(u, "input_tokens"),
        n(u, "cache_read_input_tokens"),
        short,
        hour,
        n(u, "output_tokens"),
    )


def claude_calls(name, u):
    main = claude_usage(u)
    advisors = []
    ordinary = []

    for step in u.get("iterations") or ():
        counts = claude_usage(step)
        if (
            "advisor" in str(step.get("type")).lower()
            and step.get("model")
            and step["model"] != "<synthetic>"
        ):
            advisors.append((model(step["model"]), counts))
        else:
            ordinary.append(counts)

    if advisors:
        # Detect aggregates that already exclude advisor usage.
        base = tuple(map(sum, zip(*ordinary))) if ordinary else None
        extra = tuple(map(sum, zip(*(v for _, v in advisors))))
        if main != base:
            main = tuple(max(0, a - b) for a, b in zip(main, extra))

    return [(name, main)] + advisors


def claude(root, start, end):
    seen = {}

    for path in files(Path(root) / "projects", None, start):
        for row in rows(path, (b'"assistant"',)):
            if row.get("type") != "assistant":
                continue

            msg = row.get("message") or {}
            name = model(msg.get("model"))
            u = msg.get("usage")
            identity = msg.get("id") or row.get("requestId")

            if name == "<synthetic>" or not identity or not u:
                continue

            rank = (
                timestamp(row["timestamp"]),
                bool(msg.get("stop_reason")),
                n(row, "apiBlockIndex"),
            )
            latest(seen, key(identity), rank, claude_calls(name, u))

    return totals(seen.values(), start, end)


def muse(root, start, end):
    seen = {}

    for path in files(Path(root) / "sessions", "session.jsonl", start):
        for row in rows(path, (b'"model_completed"', b'"automated_review_completed"')):
            p = row.get("payload") or {}
            event = p.get("event") or {}
            u = event.get("usage")
            identity = p.get("source_run_record_id") or row.get("id")

            if event.get("kind") not in ("model_completed", "automated_review_completed") or not identity or not u:
                continue

            read = max(n(u, "cached_tokens"), n(u, "cache_read_tokens"), n(u, "cached_input_tokens"))
            name = event.get("model")
            counts = (
                n(u, "non_cached_input_tokens") or max(0, n(u, "input_tokens") - read),
                read,
                n(u, "cache_write_tokens"),
                0,
                n(u, "output_tokens"),
            )

            latest(
                seen,
                key(identity),
                (row["recorded_at"],),
                [(model(name.get("model_id") if isinstance(name, dict) else name), counts)],
            )

    return totals(seen.values(), start, end)


def codex_usage(u):
    read = n(u, "cached_input_tokens")
    write = n(u, "cache_write_input_tokens")
    return (
        max(0, n(u, "input_tokens") - read - write),
        read,
        write,
        0,
        n(u, "output_tokens"),
    )


def snapshot(u):
    if u:
        return n(u, "total_tokens") or (
            n(u, "input_tokens"),
            n(u, "output_tokens"),
        )
    return None


def codex(root, start, end):
    modern = {}
    legacy = {}
    covered = set()
    missing = set()

    markers = (
        b'"session_meta"',
        b'"turn_context"',
        b'"token_usage_record"',
        b'"token_count"',
    )

    paths = [path for top in ("sessions", "archived_sessions") if (Path(root) / top).is_dir()
             for path in files(Path(root) / top, None, start)]

    for path in paths:
        scope = key(str(path))
        name = "unknown"
        previous = None

        for row in rows(path, markers):
            kind = row.get("type")
            p = row.get("payload") or {}

            if kind == "session_meta":
                if p.get("id"):
                    scope = key(p["id"])
                name, previous = "unknown", None
                continue

            if kind == "turn_context":
                name = model(p.get("model"))
                continue

            if kind == "token_usage_record":
                u = p.get("usage")
                snap = snapshot(p.get("thread_token_usage"))
            elif kind == "event_msg" and p.get("type") == "token_count":
                info = p.get("info") or {}
                u = info.get("last_token_usage")
                snap = snapshot(info.get("total_token_usage"))
            else:
                continue

            if not u:
                continue

            t = timestamp(row["timestamp"])
            counts = codex_usage(u)
            anchor = (
                (scope, snap)
                if snap is not None
                else (scope, None, t, counts)
            )

            if kind == "token_usage_record":
                rid = p.get("response_id")
                identity = key(rid) if rid else anchor

                if snap is not None:
                    covered.add(anchor)

                if identity not in modern or t >= modern[identity][0]:
                    modern[identity] = (t, name, counts, anchor)

            else:
                if not any(counts) or (snap is None and previous == counts):
                    continue

                previous = counts

                if snap is None:
                    missing.add(scope)

                # Repeated snapshots belong to their first observation.
                if anchor not in legacy or t < legacy[anchor][0]:
                    legacy[anchor] = (t, name, counts)

    def unique():
        no_total = Counter()
        unmatched = Counter()

        for t, name, counts, anchor in modern.values():
            yield (t,), [(name, counts)]

            scope, snap = anchor[:2]
            if snap is None:
                no_total[scope, counts] += 1
            elif scope in missing and anchor not in legacy:
                unmatched[scope, counts] += 1

        for anchor, (t, name, counts) in legacy.items():
            if anchor in covered:
                continue

            scope, snap = anchor[:2]
            sig = (scope, counts)

            # Match equal usage one-for-one when a cumulative total is absent.
            if snap is None and unmatched[sig]:
                unmatched[sig] -= 1
            elif no_total[sig]:
                no_total[sig] -= 1
            else:
                yield (t,), [(name, counts)]

    return totals(unique(), start, end)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--claude", action="append", required=True)
    parser.add_argument("--codex", required=True)
    parser.add_argument("--muse", required=True)
    parser.add_argument(
        "--from", dest="first", type=date.fromisoformat, required=True
    )
    parser.add_argument(
        "--to", dest="last", type=date.fromisoformat, required=True
    )
    args = parser.parse_args()

    if args.last < args.first:
        parser.error("Reversed date range")

    start = midnight(args.first)
    end = midnight(args.last + timedelta(days=1))

    result = {
        "claude": {
            d: claude(d, start, end)
            for d in dict.fromkeys(args.claude)
        },
        "codex": codex(args.codex, start, end),
        "muse": muse(args.muse, start, end),
    }
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError):
        raise SystemExit(1) from None