#!/usr/bin/env python3
"""Counts the last full days again with a second, independent counter and compares the two.

  python3 accuracy/check.py [--days N] [--fresh]

It compares with what Bar Tab has saved. With --fresh the code in this folder counts anew, which is what you want after
a change to it. It prints sums, percentages and model names, never your account names or anything from your sessions.

A small difference is normal. Bar Tab remembers answers whose logs the tool has deleted since, and the two put an answer
that runs over midnight on different days. It ends with an error when an account is off by more than 1%.
"""
import contextlib, io, os, sqlite3, sys, time
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
sys.path[:0] = [os.path.dirname(os.path.dirname(os.path.abspath(__file__))), os.path.dirname(os.path.abspath(__file__))]
import collector, second_count

TOOLS = {"claude": "Claude Code", "codex": "Codex", "muse": "Muse Code"}  # the second counter knows these


def first(account, info, start, end, fresh):
    if fresh:
        db = sqlite3.connect(":memory:")
        db.executescript(collector.SCHEMA)
        collector.ACCOUNTS.clear()
        collector.ACCOUNTS[account] = info
        with contextlib.redirect_stderr(io.StringIO()):  # it would name the files it skips
            collector.scan(db, (time.time() - start) / 86400)
    else:
        db = sqlite3.connect("file:%s?mode=ro" % os.path.join(collector.DATA, "usage.db"), uri=True)
    return {model or "unknown": counts for model, *counts in db.execute(
        """select model, sum(input), sum(cache_read), sum(cache_write), sum(cache_write_1h), sum(output), sum(answers) from (%s)
        where account=? and ts>=? and ts<? group by 1""" % collector.answers_sql(db, {}, start, end), (account, start, end))}


def second(tool, folder, start, end):
    if not os.path.isdir(folder):
        return {}
    found = getattr(second_count, tool)(folder, start * second_count.US, end * second_count.US)
    return {model: [use[field] for field in second_count.FIELDS] for model, use in found.items()}


def main(args):
    if {"-h", "--help"} & set(args):
        return print(__doc__)
    days = int(args[args.index("--days") + 1]) if "--days" in args else 3
    if not collector.ACCOUNTS:
        collector.use(collector.load_config())
    start, end = (second_count.midnight(date.today() - timedelta(days=n)) // second_count.US for n in (days, 0))
    jobs, number = [], {}
    with ProcessPoolExecutor(4) as pool:
        for account, info in collector.ACCOUNTS.items():
            tool = info["tool"]
            number[tool] = number.get(tool, 0) + 1
            if tool in TOOLS:
                jobs.append(("%s %d" % (TOOLS[tool], number[tool]), pool.submit(first, account, dict(info), start, end, "--fresh" in args),
                             pool.submit(second, tool, collector.account_path(info["home"]), start, end)))
        off = False
        print("%s to %s, counted twice" % (date.fromtimestamp(start), date.fromtimestamp(end - 1)))
        for name, *both in jobs:
            broke = [type(job.exception()).__name__ for job in both if job.exception()]
            if broke:  # only the kind of error, because its text can hold a path
                off = True
                print("%-14s could not be counted: %s" % (name, ", ".join(broke)))
                continue
            one, two = (job.result() for job in both)
            sums = [[sum(use[i] for use in side.values()) for i in range(6)] for side in (one, two)]
            whole = [sum(side[:5]) for side in sums]
            print("%-14s %s written, %s in all, %s answers: %s" % (name, format(sums[0][4], ","), format(whole[0], ","), format(sums[0][5], ","),
                  "the same" if one == two else "%.3f%% of the second count" % (100 * whole[0] / whole[1]) if whole[1] else "the second counter found nothing"))
            off = off or any(abs(x - y) > .01 * max(x, y) for x, y in ((whole[0], whole[1]), (sums[0][4], sums[1][4])))
            for model in sorted(set(one) | set(two)):
                a, b = one.get(model, [0] * 6), two.get(model, [0] * 6)
                for field, x, y in zip(second_count.FIELDS, a, b):
                    if x != y:
                        print("    %s, %s: %s here, %s there" % (model, field, format(x, ","), format(y, ",")))
    return int(off)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
