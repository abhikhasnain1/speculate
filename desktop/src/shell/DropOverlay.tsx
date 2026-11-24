import { useEffect, useRef, useState } from 'react';
import { Icon, toast } from '../ui';
import { navigate, useRoute } from '../app/router';
import { resolveImportPaths, skippedNotice } from '../lib/import-paths';
import { emitShellEvent, noteDragPoint } from './events';

/** The pictures a zine takes (the engine turns WebP and GIF into PNG). */
const IMAGE_RE = /\.(png|jpe?g|gif|webp)$/i;

/** Where a drop goes: image drops on a zine studio add images; everything else opens Import on Sources. */
export function dropTarget(path: string): 'add-images' | 'import-files' {
  return /^\/zines\/[^/]+$/.test(path) ? 'add-images' : 'import-files';
}

export function handleDrop(path: string, files: string[]): void {
  if (files.length === 0) return;
  if (dropTarget(path) === 'add-images') {
    const images = files.filter((f) => IMAGE_RE.test(f));
    if (images.length < files.length)
      toast({
        tone: 'danger',
        title: images.length === 0 ? 'Only pictures can be added' : 'Some files were left out',
        description:
          'A zine takes PNG, JPEG, WebP and GIF pictures. Other files cannot be added to a page.',
      });
    if (images.length > 0) emitShellEvent('add-images', images);
    return;
  }
  // Import takes EPUB, Word, Markdown, TXT and PDF files and folders. Say what is left out; the rest still opens in the sheet.
  resolveImportPaths(files, ({ accepted, skipped }) => {
    if (skipped.length > 0)
      toast({ tone: 'warning', ...skippedNotice(skipped, accepted.length === 0) });
    if (accepted.length === 0) return;
    emitShellEvent(
      'import-files',
      accepted.map((a) => a.path),
    );
    navigate('/sources?import=1');
  });
}

export function DropOverlay() {
  const route = useRoute();
  const pathRef = useRef(route.path);
  pathRef.current = route.path;
  const [over, setOver] = useState(false);
  useEffect(() => {
    const platform = window.speculate;
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth += 1;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) noteDragPoint(e.clientX, e.clientY);
    };
    const end = () => {
      depth = 0;
      setOver(false);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over, true);
    window.addEventListener('drop', end);
    window.addEventListener('dragend', end);
    const offDrop = platform?.onFilesDropped((paths) => {
      end();
      handleDrop(pathRef.current, paths);
    });
    const offOpen = platform?.onOpenFiles((paths) => handleDrop('/', paths));
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('drop', end);
      window.removeEventListener('dragend', end);
      offDrop?.();
      offOpen?.();
    };
  }, []);
  if (!over) return null;
  const images = dropTarget(route.path) === 'add-images';
  return (
    <div
      className={`sp-drop ${images ? 'sp-drop--zine' : ''}`}
      data-testid="drop-overlay"
      aria-hidden="true"
    >
      <div className="sp-drop__card">
        <Icon name={images ? 'image-add' : 'download'} size={32} />
        <span className="t-title">{images ? 'Drop to add pictures' : 'Drop to import'}</span>
        <span className="t-meta">
          {images
            ? 'Drop on a picture frame to fill it, or on the page to add a picture.'
            : 'EPUB, Word, Markdown, text and PDF files open in Import.'}
        </span>
      </div>
    </div>
  );
}
