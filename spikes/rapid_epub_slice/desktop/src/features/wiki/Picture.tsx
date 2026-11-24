import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Dialog } from '../../ui';
import { imageFile } from './markdown';
import { isAnimatedImage, wikiImageUrl } from './images';

/** Reduced motion: the OS setting or the in-app switch (<html data-motion="reduced">). */
export function wikiReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduced')
    return true;
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * One bundled picture. A still is an `<img>`. An animation is an `<img>` while it plays and, when it is stopped (reduced
 * motion starts it stopped), a `<canvas>` holding its first frame, so nothing moves until the reader presses Play.
 */
function Media({
  url,
  alt,
  animated,
  playing,
  className,
}: {
  url: string;
  alt: string;
  animated: boolean;
  playing: boolean;
  className: string;
}): ReactNode {
  if (!animated || playing)
    return <img className={className} src={url} alt={alt} loading="lazy" decoding="async" />;
  return <FirstFrame url={url} alt={alt} className={className} />;
}

function FirstFrame({ url, alt, className }: { url: string; alt: string; className: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const img = new Image();
    let alive = true;
    img.onload = () => {
      const c = ref.current;
      if (!alive || !c) return;
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d')?.drawImage(img, 0, 0);
    };
    img.src = url;
    return () => {
      alive = false;
      img.onload = null;
    };
  }, [url]);
  return <canvas ref={ref} className={className} role="img" aria-label={alt} data-still="true" />;
}

/** A picture on its own line: a figure that opens full size on click or Enter, with Play/Pause for animations. */
export function WikiFigure({ alt, src }: { alt: string; src: string }): ReactNode {
  const url = wikiImageUrl(src);
  const name = imageFile(src);
  const animated = name ? isAnimatedImage(name) : false;
  const [playing, setPlaying] = useState(() => !wikiReducedMotion());
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (!url) return <p>{alt}</p>;
  const toggle = (
    <Button size="sm" onClick={() => setPlaying((p) => !p)} aria-pressed={playing}>
      {playing ? 'Pause animation' : 'Play animation'}
    </Button>
  );
  return (
    <figure className="sp-wiki__fig">
      <button
        ref={opener}
        type="button"
        className="sp-wiki__figbtn"
        aria-label={`Open full size: ${alt}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Media url={url} alt={alt} animated={animated} playing={playing} className="sp-wiki__img" />
      </button>
      <figcaption className="sp-wiki__figcap">
        <span>{alt}</span>
        {animated ? <span className="sp-wiki__figctl">{toggle}</span> : null}
      </figcaption>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Picture"
        description={alt}
        size="lg"
        className="sp-wiki__viewer"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          opener.current?.focus();
        }}
        footer={animated ? toggle : undefined}
      >
        <Media
          url={url}
          alt={alt}
          animated={animated}
          playing={playing}
          className="sp-wiki__viewerimg"
        />
      </Dialog>
    </figure>
  );
}

/** A picture inside a line of text: shown in place, never enlarged. */
export function WikiInlinePicture({ alt, src }: { alt: string; src: string }): ReactNode {
  const url = wikiImageUrl(src);
  const name = imageFile(src);
  if (!url || !name) return alt;
  return (
    <Media
      url={url}
      alt={alt}
      animated={isAnimatedImage(name)}
      playing={!wikiReducedMotion()}
      className="sp-wiki__img sp-wiki__img--inline"
    />
  );
}
