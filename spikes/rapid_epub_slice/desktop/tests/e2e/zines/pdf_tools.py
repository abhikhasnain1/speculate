"""PDF inspection for the zine export tests (pypdfium2 for text and rendering, pypdf for structure). One JSON document per command.

  info <pdf>                       page count, page sizes in mm
  words <pdf> <page>               words with boxes in mm (top-left origin)
  raster <pdf> <page> <dpi> <png>  render a page
  grey <pdf> <page>                are all pixels grey? (max channel spread at 72 dpi)
  coverage <pdf> <page> x y w h    share of dark pixels inside a rectangle given in mm
  compare <a.png> <b.png>          mean absolute difference and share of strongly different pixels
"""
import json
import sys

MM = 72 / 25.4


def render(page, dpi):
    return page.render(scale=dpi / 72).to_pil().convert("RGB")


def main(argv):
    cmd = argv[1]
    if cmd == "compare":
        from PIL import Image, ImageChops
        a = Image.open(argv[2]).convert("RGB")
        b = Image.open(argv[3]).convert("RGB")
        if a.size != b.size:
            b = b.resize(a.size)
        d = ImageChops.difference(a, b).convert("L")
        hist = d.histogram()
        n = sum(hist)
        print(json.dumps({"size": a.size, "mean": sum(i * c for i, c in enumerate(hist)) / n, "strong": sum(hist[65:]) / n}))
        return
    if cmd == "info":
        from pypdf import PdfReader
        r = PdfReader(argv[2])
        print(json.dumps({"pages": len(r.pages), "sizes_mm": [[round(float(p.mediabox.width) / MM, 2), round(float(p.mediabox.height) / MM, 2)] for p in r.pages]}))
        return
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(argv[2])
    page = doc[int(argv[3])]
    if cmd == "words":
        _, height = page.get_size()
        tp = page.get_textpage()
        text = tp.get_text_range()
        words, cur, box = [], "", None
        for i, ch in enumerate(text):
            if ch.isspace() or ch in "\r\n":
                if cur:
                    words.append((cur, box))
                cur, box = "", None
                continue
            l, b, r, t = tp.get_charbox(i)
            box = (l, b, r, t) if box is None else (min(box[0], l), min(box[1], b), max(box[2], r), max(box[3], t))
            cur += ch
        if cur:
            words.append((cur, box))
        print(json.dumps([[round(b[0] / MM, 2), round((height - b[3]) / MM, 2), round(b[2] / MM, 2), round((height - b[1]) / MM, 2), w] for w, b in words]))
    elif cmd == "raster":
        render(page, int(argv[4])).save(argv[5])
        print(json.dumps({"ok": True}))
    elif cmd == "grey":
        img = render(page, 72)
        spread = max(max(px) - min(px) for px in set(img.getdata()))
        print(json.dumps({"spread": spread, "width": img.width, "height": img.height}))
    elif cmd == "coverage":
        x, y, w, h = (float(v) for v in argv[4:8])
        img = render(page, 72)
        crop = img.crop((round(x * MM), round(y * MM), round((x + w) * MM), round((y + h) * MM)))
        px = list(crop.getdata())
        dark = sum(1 for p in px if sum(p) / 3 < 200)
        print(json.dumps({"dark": dark / max(1, len(px)), "pixels": len(px)}))


main(sys.argv)
