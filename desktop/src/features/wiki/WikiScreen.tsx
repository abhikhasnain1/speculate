import './wiki.css';
import { useEffect, useRef } from 'react';
import { Icon, SearchField, cx } from '../../ui';
import { replaceRoute, useRoute } from '../../app/router';
import { useSessionState } from '../../lib/sessionState';
import { ScreenFrame } from '../../shell';
import {
  ARTICLES,
  FIRST_ARTICLE,
  findArticle,
  neighbours,
  searchArticles,
  sections,
  wikiPath,
} from './articles';
import { BlockView } from './MarkdownView';

/** Scrolls the screen body only (scrollIntoView would also move the shell around it). */
function scrollToEl(el: HTMLElement | null, topOfPage = false): void {
  const scroller = el?.closest<HTMLElement>('.sp-screen__body');
  if (!el || !scroller) return;
  if (topOfPage) scroller.scrollTop = 0;
  else
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
}

export function WikiScreen({ slug }: { slug?: string }) {
  const route = useRoute();
  const at = route.query.get('at');
  const [query, setQuery] = useSessionState('wiki.query', '');
  const article = slug ? findArticle(slug) : FIRST_ARTICLE;
  const topRef = useRef<HTMLHeadingElement>(null);
  const shown = searchArticles(query);
  const groups = sections(shown);

  // A new article starts at its top; a link with ?at= scrolls to that heading.
  useEffect(() => {
    if (!article) return;
    const target = at ? document.getElementById(at) : null;
    if (target) scrollToEl(target);
    else scrollToEl(topRef.current, true);
  }, [article?.slug, at]);

  const anchor = (id: string) => {
    replaceRoute(wikiPath(article!.slug, id));
    scrollToEl(document.getElementById(id));
  };
  const { prev, next } = article ? neighbours(article.slug) : {};

  return (
    <ScreenFrame header={{ title: 'Wiki', subtitle: 'How to use Speculate. It works offline.' }}>
      <div className="sp-wiki" data-testid="screen-wiki">
        <nav className="sp-wiki__nav" aria-label="Wiki articles">
          <SearchField
            className="sp-wiki__search"
            value={query}
            onValueChange={setQuery}
            placeholder="Search the Wiki"
            label="Search the Wiki"
            size="sm"
          />
          {groups.length === 0 ? (
            <p className="t-meta sp-wiki__none" role="status">
              No article mentions that.
            </p>
          ) : (
            groups.map((g) => (
              <section key={g.name} aria-label={g.name} className="sp-wiki__group">
                <h2 className="t-label sp-wiki__grouptitle">{g.name}</h2>
                <ul className="sp-wiki__list">
                  {g.items.map((a) => (
                    <li key={a.slug}>
                      <a
                        href={`#${wikiPath(a.slug)}`}
                        className={cx('sp-wiki__item', a.slug === article?.slug && 'is-active')}
                        aria-current={a.slug === article?.slug ? 'page' : undefined}
                      >
                        {a.meta.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </nav>
        {article ? (
          <article className="sp-wiki__article" aria-labelledby="wiki-title">
            <p className="t-label sp-wiki__eyebrow">{article.meta.section}</p>
            <h1 id="wiki-title" ref={topRef} className="t-title sp-wiki__title">
              {article.meta.title}
            </h1>
            {article.blocks.map((b, i) => (
              <BlockView key={i} block={b} slug={article.slug} onAnchor={anchor} />
            ))}
            <nav className="sp-wiki__pager" aria-label="Previous and next article">
              {prev ? (
                <a href={`#${wikiPath(prev.slug)}`} className="sp-wiki__pagerlink" rel="prev">
                  <span className="t-meta">Previous</span>
                  <span className="sp-wiki__pagertitle">
                    <Icon name="arrow-left" size={16} />
                    {prev.meta.title}
                  </span>
                </a>
              ) : (
                <span />
              )}
              {next ? (
                <a
                  href={`#${wikiPath(next.slug)}`}
                  className="sp-wiki__pagerlink sp-wiki__pagerlink--next"
                  rel="next"
                >
                  <span className="t-meta">Next</span>
                  <span className="sp-wiki__pagertitle">
                    {next.meta.title}
                    <Icon name="arrow-right" size={16} />
                  </span>
                </a>
              ) : null}
            </nav>
          </article>
        ) : (
          <div className="sp-wiki__article" role="status">
            <h1 className="t-title sp-wiki__title">No such article</h1>
            <p>
              There is no Wiki article called <code className="sp-wiki__code">{slug}</code>. Pick
              one from the list, or{' '}
              <a href={`#${wikiPath(ARTICLES[0]!.slug)}`} className="sp-wiki__link">
                start at the beginning
              </a>
              .
            </p>
          </div>
        )}
      </div>
    </ScreenFrame>
  );
}
