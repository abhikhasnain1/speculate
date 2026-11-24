from __future__ import annotations

import html
import zipfile
from pathlib import Path


def prose(word: str, count: int = 120) -> str:
    return " ".join([word, "moves", "through", "a", "synthetic", "sentence"] * (count // 6 + 1))


def make_epub(
    path: Path,
    sections: list[dict[str, object]],
    *,
    version: str = "3.0",
    title: str = "Synthetic Orbit",
    author: str = "Example Writer",
    fixed_layout: bool = False,
    rights: bool = False,
    encryption_ref: str | None = None,
    image_only: bool = False,
    image_wrappers_only: bool = False,
    ibooks_fixed_layout: bool = False,
    unsafe_opf_declaration: str = "",
    use_ncx: bool = False,
    repeat_first_spine: bool = False,
    extra_navigation_candidates: int = 0,
) -> Path:
    container = """<?xml version="1.0"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
  <rootfiles><rootfile full-path="OPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"""

    manifest_lines: list[str] = []
    spine_lines: list[str] = []
    documents: dict[str, str] = {}
    for index, section in enumerate(sections):
        item_id = f"doc{index}"
        filename = str(section["filename"])
        media_type = "image/png" if image_only else "application/xhtml+xml"
        manifest_lines.append(f'<item id="{item_id}" href="{html.escape(filename)}" media-type="{media_type}"/>')
        linear = "no" if section.get("linear") is False else "yes"
        spine_lines.append(f'<itemref idref="{item_id}" linear="{linear}"/>')
        if not image_only:
            semantic = str(section.get("semantic", ""))
            semantic_on_container = bool(section.get("semantic_container", False))
            semantic_attr = (
                f' epub:type="{html.escape(semantic)}"'
                if semantic and not semantic_on_container
                else ""
            )
            if image_wrappers_only:
                body_content = '<img src="../image.png" alt=""/>'
            else:
                paragraphs = "".join(
                    f"<p>{html.escape(str(text))}</p>" for text in section.get("paragraphs", [])
                )
                if semantic and semantic_on_container:
                    body_content = (
                        f'<section epub:type="{html.escape(semantic)}">{paragraphs}</section>'
                    )
                else:
                    body_content = paragraphs
            documents[f"OPS/{filename}"] = f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>{html.escape(str(section['label']))}</title></head>
<body{semantic_attr}><h1>{html.escape(str(section['label']))}</h1>{body_content}</body></html>"""

    if repeat_first_spine and spine_lines:
        spine_lines.append(spine_lines[0])

    if use_ncx:
        manifest_lines.append('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>')
        manifest_lines.extend(
            f'<item id="ncx-extra-{index}" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
            for index in range(extra_navigation_candidates)
        )
    else:
        manifest_lines.append('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>')
        manifest_lines.extend(
            f'<item id="nav-extra-{index}" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
            for index in range(extra_navigation_candidates)
        )
    toc_links = "".join(
        f'<li><a href="{html.escape(str(section["filename"]))}">{html.escape(str(section["label"]))}</a></li>'
        for section in sections
        if not image_only
    )
    body_target = str(next((s["filename"] for s in sections if "bodymatter" in str(s.get("semantic", ""))), sections[0]["filename"]))
    nav = f"""<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>{toc_links}</ol></nav>
<nav epub:type="landmarks"><ol><li><a epub:type="bodymatter" href="{html.escape(body_target)}">Story</a></li></ol></nav>
</body></html>"""
    ncx_points = "".join(
        f'<navPoint id="point{index}"><navLabel><text>NCX {html.escape(str(section["label"]))}</text></navLabel>'
        f'<content src="{html.escape(str(section["filename"]))}"/></navPoint>'
        for index, section in enumerate(sections)
        if not image_only
    )
    ncx = f"""<?xml version="1.0"?>
<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd">
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>{ncx_points}</navMap></ncx>"""
    fixed_meta = '<meta property="rendition:layout">pre-paginated</meta>' if fixed_layout else ""
    if ibooks_fixed_layout:
        fixed_meta += '<meta name="ibooks:fixed-layout" content="true"/>'
    spine_toc_attr = ' toc="ncx"' if use_ncx else ""
    opf = f"""<?xml version="1.0"?>{unsafe_opf_declaration}
<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" version="{version}" unique-identifier="id">
<metadata><dc:identifier id="id">synthetic-id</dc:identifier><dc:title>{html.escape(title)}</dc:title>
<dc:creator>{html.escape(author)}</dc:creator><dc:language>en</dc:language>{fixed_meta}</metadata>
<manifest>{''.join(manifest_lines)}</manifest><spine{spine_toc_attr}>{''.join(spine_lines)}</spine></package>"""

    compression = zipfile.ZIP_DEFLATED
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        archive.writestr("META-INF/container.xml", container, compress_type=compression)
        archive.writestr("OPS/package.opf", opf, compress_type=compression)
        if use_ncx:
            archive.writestr("OPS/toc.ncx", ncx, compress_type=compression)
        else:
            archive.writestr("OPS/nav.xhtml", nav, compress_type=compression)
        for member, content in documents.items():
            archive.writestr(member, content, compress_type=compression)
        if image_wrappers_only:
            archive.writestr("OPS/image.png", b"not-a-real-image", compress_type=compression)
        if image_only:
            for section in sections:
                archive.writestr(f"OPS/{section['filename']}", b"not-a-real-image", compress_type=compression)
        if rights:
            archive.writestr("META-INF/rights.xml", "<rights/>", compress_type=compression)
        if encryption_ref:
            encryption = f"""<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<EncryptedData><CipherData><CipherReference URI="{html.escape(encryption_ref)}"/></CipherData></EncryptedData>
</encryption>"""
            archive.writestr("META-INF/encryption.xml", encryption, compress_type=compression)
    return path


def standard_sections() -> list[dict[str, object]]:
    return [
        {
            "filename": "front/copyright.xhtml",
            "label": "Copyright",
            "semantic": "frontmatter copyright-page",
            "paragraphs": [prose("rights", 30)],
        },
        {
            "filename": "text/chapter-01.xhtml",
            "label": "Chapter One",
            "semantic": "bodymatter chapter",
            "paragraphs": [prose("red"), prose("quiet", 90)],
        },
        {
            "filename": "text/chapter-02.xhtml",
            "label": "Chapter Two",
            "semantic": "chapter",
            "paragraphs": [prose("blue"), prose("distant", 90)],
        },
        {
            "filename": "back/afterword.xhtml",
            "label": "Afterword",
            "semantic": "",
            "paragraphs": [prose("commentary", 420), prose("history", 420)],
        },
        {
            "filename": "back/about-author.xhtml",
            "label": "About the Author",
            "semantic": "backmatter",
            "paragraphs": [prose("biography", 180)],
        },
    ]
