#!/usr/bin/python3
"""Genera macos/zmd.icns da data/zmd.svg (gira su Linux: serve solo librsvg).

Il quadrato arrotondato occupa 824/1024 px, come chiedono le linee guida
delle icone macOS.
"""
import os
import struct

import gi

gi.require_version("Rsvg", "2.0")
import cairo  # noqa: E402
from gi.repository import Rsvg  # noqa: E402

HERE = os.path.dirname(os.path.realpath(__file__))
SVG = os.path.join(HERE, "..", "data", "zmd.svg")
OUT = os.path.join(HERE, "..", "macos", "zmd.icns")
# tipo icns → lato in pixel (PNG)
TYPES = [("icp4", 16), ("icp5", 32), ("icp6", 64), ("ic07", 128), ("ic08", 256),
         ("ic09", 512), ("ic10", 1024), ("ic11", 32), ("ic12", 64), ("ic13", 256), ("ic14", 512)]


def png(size):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    cr = cairo.Context(surf)
    k = size / 1024
    scale = 824 / 112 * k          # il rettangolo nell'SVG è 112×112 a partire da (8, 8)
    cr.translate(100 * k - 8 * scale, 100 * k - 8 * scale)
    cr.scale(scale, scale)
    handle = Rsvg.Handle.new_from_file(SVG)
    vp = Rsvg.Rectangle()
    vp.x, vp.y, vp.width, vp.height = 0, 0, 128, 128
    handle.render_document(cr, vp)
    import io
    buf = io.BytesIO()
    surf.write_to_png(buf)
    return buf.getvalue()


def main():
    body = b""
    for t, size in TYPES:
        data = png(size)
        body += t.encode() + struct.pack(">I", len(data) + 8) + data
    with open(OUT, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)
    print(OUT, os.path.getsize(OUT), "byte")


if __name__ == "__main__":
    main()
