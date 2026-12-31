#!/usr/bin/env python3
"""Joins app/src and the two typefaces into app/widget.html, the one file the app shows. --check only compares."""
import base64, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def read(*parts):
    with open(os.path.join(HERE, *parts), encoding="utf-8") as file:
        return file.read()


def face(name):
    with open(os.path.join(HERE, "type", "BarTab-%s.ttf" % name), "rb") as file:
        return '@font-face{font-family:"BarTab %s";src:url(data:font/ttf;base64,%s)}\n' % (name, base64.b64encode(file.read()).decode())


page = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Bar Tab</title>
<style>
/* Made by app/build.py from app/src. BarTab Narrow and Wide are drawn by app/type/font.py. */
%s%s</style>
<body>
%s<script id="logic">
%s</script>
<script>
%s</script>
</body>
</html>
""" % (face("Narrow") + face("Wide"), read("src", "style.css"), read("src", "body.html"), read("src", "logic.js"), read("src", "page.js"))

if "--check" in sys.argv:
    sys.exit(0 if page == read("widget.html") else "app/widget.html is older than app/src: run app/build.py")
with open(os.path.join(HERE, "widget.html"), "w", encoding="utf-8") as file:
    file.write(page)
