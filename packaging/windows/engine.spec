# Build with the validated environment and a fresh external --workpath/--distpath.
from pathlib import Path
import os
from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules, copy_metadata

repository = Path(SPECPATH).parents[1]
engine = repository / "spikes" / "rapid_epub_slice" / "engine"
datas = collect_data_files("en_core_web_sm") + copy_metadata("en-core-web-sm")
datas += collect_data_files("pypdfium2") + collect_data_files("pypdfium2_raw") + copy_metadata("pypdfium2")
# LemmInflect (Compose word forms): its dictionary and models are data files next to the package.
datas += collect_data_files("lemminflect")
pdfium_binaries = collect_dynamic_libs("pypdfium2_raw")
# python-docx (Word sources and texts) imports its own template and schema parts lazily; keep its package data.
datas += collect_data_files("docx")
datas += [(str(engine / "wisp_slice" / "resources"), "wisp_slice/resources")]
# Zine PDFs (engine /v2) use Inter instanced from its variable fonts. They are engine-owned resources
# (wisp_slice/resources/fonts/inter), so the line above already bundles them where wisp_slice.v2.zines.fonts looks first.
for name in ("Inter-Variable.ttf", "Inter-Italic-Variable.ttf", "OFL-Inter.txt"):
    if not (engine / "wisp_slice" / "resources" / "fonts" / "inter" / name).is_file():
        raise RuntimeError("A required zine font file is missing: " + name)
receipt = Path(os.environ["WISP_ENGINE_BUILD_RECEIPT"])
if not receipt.is_file():
    raise RuntimeError("Build through build_candidate.py so the engine has a verified build receipt.")
datas += [(str(receipt), ".")]
hidden = ["en_core_web_sm", "uvicorn.logging", "uvicorn.loops.asyncio", "uvicorn.protocols.http.h11_impl", "uvicorn.lifespan.on"]
hidden += collect_submodules("spacy", filter=lambda name: ".tests" not in name)
# fontTools: zine PDFs instance a variable font in memory (fontTools.varLib.instancer imports many modules lazily).
hidden += collect_submodules("fontTools", filter=lambda name: ".tests" not in name and ".test" not in name.rsplit(".", 1)[-1:])
hidden += ["fontTools.ttLib.tables._f_v_a_r", "fontTools.ttLib.tables._g_v_a_r", "fontTools.ttLib.tables._a_v_a_r",
           "fontTools.ttLib.tables.otConverters", "fontTools.varLib.instancer"]
hidden += collect_submodules("wisp_slice.v2")
hidden += collect_submodules("docx")
hidden += collect_submodules("lemminflect")
# umap, pynndescent, numba, llvmlite and scikit-learn are imported lazily inside wisp_slice/v2/layout.py (only when a layout job
# runs). PyInstaller's own analysis follows those imports and its hooks (umap, numba, llvmlite, sklearn) collect the rest: a
# frozen build with the stock hooks passes `smoke_engine.py`'s tiny UMAP fit, which is the guard if that ever stops being true.
hidden += ["reportlab.pdfbase.ttfonts", "reportlab.pdfbase._fontdata", "PIL.Image"]
a = Analysis([str(Path(SPECPATH) / "engine_entry.py")], pathex=[str(engine)], binaries=pdfium_binaries, datas=datas,
             hiddenimports=hidden, hookspath=[], hooksconfig={}, runtime_hooks=[],
             excludes=["torch", "tensorflow", "jax", "jaxlib", "cupy", "transformers", "spacy_transformers", "matplotlib", "pandas", "IPython", "notebook", "tkinter", "pytest",
                       # Copyleft packages that may leak in from a system site-packages (PyMuPDF is AGPL-3.0); never ship them.
                       "fitz", "pymupdf", "pymupdfb", "tesseract", "txt2tags", "lab"],
             noarchive=False, optimize=0)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="wisp-engine", debug=False,
          bootloader_ignore_signals=False, strip=False, upx=False, console=False,
          disable_windowed_traceback=True)
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="wisp-engine")
