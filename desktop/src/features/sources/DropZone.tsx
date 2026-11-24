import type { ReactNode } from 'react';
import { Button } from '../../ui';
import { canReveal, pickFiles, pickFolder, SOURCE_EXTENSIONS } from '../library/shell-adapter';
import { openImport } from './ImportSheet';

/** The big drop zone. It lives only in empty states; elsewhere the header has an Import button. */
export function DropZone({ children }: { children?: ReactNode }) {
  const choose = async (folder: boolean) => {
    const paths = folder
      ? await pickFolder('Choose a folder to import')
      : await pickFiles('Choose texts to import', SOURCE_EXTENSIONS);
    openImport({ paths });
  };
  return (
    <div className="lib-dropzone" data-testid="drop-zone">
      <p className="lib-dropzone__title t-16">Drop EPUB, Word, PDF or text files here</p>
      <p className="t-meta">A folder becomes a collection named after it.</p>
      <div className="lib-bar" style={{ justifyContent: 'center' }}>
        <Button
          variant="primary"
          icon="upload"
          onClick={() => (canReveal() ? void choose(false) : openImport())}
        >
          Import files
        </Button>
        <Button
          variant="secondary"
          icon="collections"
          onClick={() => (canReveal() ? void choose(true) : openImport())}
        >
          Import folder
        </Button>
        {children}
      </div>
    </div>
  );
}
