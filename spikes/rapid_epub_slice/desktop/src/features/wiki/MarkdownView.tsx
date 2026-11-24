import type { ReactNode } from 'react';
import { Icon, Kbd } from '../../ui';
import { WikiFigure, WikiInlinePicture } from './Picture';
import { resolveLink } from './markdown';
import type { Block, Inline } from './markdown';

/**
 * Renders the parsed tree as React elements. There is no innerHTML anywhere, so text can never become markup.
 * In-app links are real `<a href="#/path">` anchors (they work with the keyboard and the hash router); web addresses
 * are shown as plain text because the app has no external opener.
 */
export function InlineView({ nodes }: { nodes: readonly Inline[] }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.v;
      case 'code':
        return (
          <code key={i} className="sp-wiki__code">
            {n.v}
          </code>
        );
      case 'kbd':
        return <Kbd key={i} shortcut={n.v} className="sp-wiki__kbd" />;
      case 'strong':
        return (
          <strong key={i}>
            <InlineView nodes={n.c} />
          </strong>
        );
      case 'em':
        return (
          <em key={i}>
            <InlineView nodes={n.c} />
          </em>
        );
      case 'img':
        return <WikiInlinePicture key={i} alt={n.alt} src={n.src} />;
      case 'link': {
        const target = resolveLink(n.href);
        if (target.kind !== 'app')
          return (
            <span key={i}>
              <InlineView nodes={n.c} />
            </span>
          );
        const href = `#${target.path}${target.at ? `?at=${target.at}` : ''}`;
        return (
          <a key={i} href={href} className="sp-wiki__link">
            <InlineView nodes={n.c} />
          </a>
        );
      }
    }
  });
}

export function BlockView({
  block,
  slug,
  onAnchor,
}: {
  block: Block;
  slug: string;
  onAnchor?: (id: string) => void;
}): ReactNode {
  switch (block.t) {
    case 'h': {
      const Tag = block.level === 2 ? 'h2' : 'h3';
      return (
        <Tag id={block.id} className="sp-wiki__h" data-level={block.level}>
          <InlineView nodes={block.c} />
          <a
            href={`#/wiki/${slug}?at=${block.id}`}
            className="sp-wiki__anchor"
            aria-label="Link to this section"
            onClick={(e) => {
              e.preventDefault();
              onAnchor?.(block.id);
            }}
          >
            <Icon name="link" size={14} />
          </a>
        </Tag>
      );
    }
    case 'fig':
      return <WikiFigure alt={block.alt} src={block.src} />;
    case 'p':
      return (
        <p>
          <InlineView nodes={block.c} />
        </p>
      );
    case 'ul':
    case 'ol': {
      const List = block.t;
      return (
        <List>
          {block.items.map((it, i) => (
            <li key={i}>
              <InlineView nodes={it} />
            </li>
          ))}
        </List>
      );
    }
    case 'table':
      return (
        <div className="sp-wiki__tablewrap" role="region" tabIndex={0} aria-label="Table">
          <table className="sp-wiki__table">
            <thead>
              <tr>
                {block.head.map((c, i) => (
                  <th key={i} scope="col">
                    <InlineView nodes={c} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>
                      <InlineView nodes={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'code':
      return (
        <pre className="sp-wiki__pre">
          <code>{block.v}</code>
        </pre>
      );
    case 'note':
      return (
        <aside className="sp-wiki__note">
          <InlineView nodes={block.c} />
        </aside>
      );
  }
}
