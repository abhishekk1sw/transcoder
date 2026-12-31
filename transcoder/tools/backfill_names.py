"""One-off: copy the VOD name from json/<entryid>.json (or backup_json/) into query_mgr.name and
query_status.name where it is empty, so search by name finds older jobs too.

    cd transcoder && python3 tools/backfill_names.py          # dry run: shows what would change
    cd transcoder && python3 tools/backfill_names.py --apply  # writes
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import config  # noqa: E402
import db  # noqa: E402


def json_name(entryid):
    for d in (config.JSON_DIR, config.BACKUP_JSON_DIR):
        try:
            with open(d / ("%s.json" % entryid)) as f:
                data = json.load(f)
        except Exception:
            continue
        name = str(data.get("name") or data.get("title") or "").strip()
        if name:
            return name[:255]
    return ""


def main():
    apply = "--apply" in sys.argv
    for table in ("query_mgr", "query_status"):
        try:
            rows = db.fetch_all("SELECT entryid FROM %s WHERE name IS NULL OR name = ''" % table)
        except Exception as e:
            print("%s: skipped (%s)" % (table, e))
            continue
        found = 0
        for (entryid,) in rows:
            name = json_name(entryid)
            if not name:
                continue
            found += 1
            if apply:
                db.execute("UPDATE %s SET name=%%s WHERE entryid=%%s AND (name IS NULL OR name='')" % table, (name, entryid))
            elif found <= 10:
                print("  %s  %s -> %s" % (table, entryid, name))
        print("%s: %d rows without a name, %d found in JSON%s" % (table, len(rows), found, " (updated)" if apply else ""))
    if not apply:
        print("Dry run. Run again with --apply to write.")


if __name__ == "__main__":
    main()
