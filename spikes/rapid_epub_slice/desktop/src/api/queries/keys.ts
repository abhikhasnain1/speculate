// Query keys, one namespace per entity. Lists nest under ['<entity>', 'list', filters] and details under
// ['<entity>', 'detail', id] so `invalidate(['<entity>'])` refreshes everything of that kind.
export const qk = {
  models: () => ['models'] as const,
  sources: {
    all: ['sources'] as const,
    list: (filters: { q?: string; tag?: string } = {}) => ['sources', 'list', filters] as const,
    detail: (id: string) => ['sources', 'detail', id] as const,
    text: (id: string, offset: number, limit: number) =>
      ['sources', 'text', id, offset, limit] as const,
  },
  collections: {
    all: ['collections'] as const,
    list: () => ['collections', 'list'] as const,
    detail: (id: string) => ['collections', 'detail', id] as const,
  },
  databases: {
    all: ['databases'] as const,
    list: (filters: { q?: string; tag?: string } = {}) => ['databases', 'list', filters] as const,
    detail: (id: string) => ['databases', 'detail', id] as const,
    chunks: (id: string, offset: number, limit: number) =>
      ['databases', 'chunks', id, offset, limit] as const,
    map: (id: string) => ['databases', 'map', id] as const,
    facets: (id: string) => ['databases', 'facets', id] as const,
    regions: (id: string) => ['databases', 'regions', id] as const,
  },
  chunks: { detail: (id: string) => ['chunks', 'detail', id] as const },
  jobs: { all: ['jobs'] as const, detail: (id: string) => ['jobs', 'detail', id] as const },
  groups: {
    all: ['groups'] as const,
    list: (dbId = '') => ['groups', 'list', dbId] as const,
    detail: (id: string) => ['groups', 'detail', id] as const,
    lexicon: (id: string) => ['groups', 'lexicon', id] as const,
  },
  labels: {
    all: ['labels'] as const,
    list: (dbId: string) => ['labels', 'list', dbId] as const,
    detail: (id: string) => ['labels', 'detail', id] as const,
    scores: (id: string) => ['labels', 'scores', id] as const,
  },
  texts: {
    all: ['texts'] as const,
    list: (filters: { q?: string; tag?: string } = {}) => ['texts', 'list', filters] as const,
    detail: (id: string) => ['texts', 'detail', id] as const,
  },
  variants: {
    all: ['variants'] as const,
    detail: (id: string) => ['variants', 'detail', id] as const,
    /** A pinned revision never changes, so it caches forever. */
    at: (id: string, revision: number) => ['variants', 'at', id, revision] as const,
    changes: (id: string) => ['variants', 'changes', id] as const,
  },
  projects: {
    all: ['projects'] as const,
    list: () => ['projects', 'list'] as const,
    detail: (id: string) => ['projects', 'detail', id] as const,
  },
  zines: {
    all: ['zines'] as const,
    list: (q = '') => ['zines', 'list', q] as const,
    detail: (id: string) => ['zines', 'detail', id] as const,
    exports: (id: string) => ['zines', 'exports', id] as const,
  },
  trash: () => ['trash'] as const,
  /** Observe results are computed on demand: keyed by their inputs, never invalidated by entity changes. */
  observe: {
    query: (dbId: string, input: unknown) => ['observe', 'query', dbId, input] as const,
    compare: (cells: unknown) => ['observe', 'compare', cells] as const,
  },
} as const;
