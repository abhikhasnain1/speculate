// One method per /v2 endpoint (port of godot/speculate/api/sp_api_base.gd). Every method resolves to an ApiResult;
// use `unwrap` (TanStack Query does) to turn a failure into a thrown ApiError.
import { ApiClient, qs, type RequestInitLite } from './client';
import type {
  BuildOptions,
  CatalogOptions,
  CatalogOut,
  ChangedOut,
  CleanupOut,
  ChangesOut,
  ChunkOut,
  ChunkPage,
  CollectionOut,
  CollectionPatch,
  CollectionsOut,
  CompareCellIn,
  CompareOut,
  CreateLabelIn,
  LabelOut,
  LabelPatch,
  LabelScoresOut,
  LabelsOut,
  CreateDatabaseIn,
  CreateGroupIn,
  CreateTextIn,
  CreateVariantIn,
  CreateZineIn,
  CycleOut,
  CycleVariantIn,
  DatabaseJobOut,
  DatabaseOut,
  DatabasePatch,
  DatabasesOut,
  DeleteOut,
  EditVariantIn,
  EstimateOut,
  Facets,
  FolderPreview,
  GroupOut,
  GroupPatch,
  GroupsOut,
  Chunking,
  Exclusions,
  ImportFolderOptions,
  ImportFolderOut,
  ImportSourcesOut,
  JobOut,
  KeywordsIn,
  KeywordsOut,
  ThemeAxisWordsIn,
  ThemeAxisWordsOut,
  ThemeLeaveOneOutOut,
  ThemeOut,
  ThemeSpec,
  ThemesOut,
  ThemeVocabularyOut,
  ThemeWordBooksOut,
  ThemeWordPassagesIn,
  ThemeWordPassagesOut,
  ThemeWordsIn,
  ThemeWordsOut,
  LexiconOut,
  MapGrouping,
  MapLayoutRequest,
  MapOut,
  RegionsOut,
  ModelsOut,
  PassageChangesOut,
  PassagePreview,
  ProjectItemKind,
  ProjectOut,
  ProjectPatch,
  ProjectsOut,
  QueryIn,
  QueryRun,
  ProjectBulkOut,
  RestoreOut,
  TrashBulkOut,
  SaveExclusionsOut,
  SourceOut,
  SourcePatch,
  SourceTextOut,
  SourcesOut,
  TagOut,
  TextDetailOut,
  TextOut,
  TextPatch,
  TextsFolderOut,
  TextsOut,
  TrashKind,
  TrashOut,
  VariantOut,
  VariantPatch,
  ZineAssetOut,
  ZineExportsOut,
  ZineOut,
  ZinePatch,
  ZinesOut,
} from './types';

type Init = RequestInitLite;

export function createEndpoints(client: ApiClient) {
  const get = <T>(path: string, init?: Init) => client.request<T>('GET', path, undefined, init);
  const post = <T>(path: string, body: unknown = {}, init?: Init) =>
    client.request<T>('POST', path, body, init);
  const patch = <T>(path: string, body: unknown, init?: Init) =>
    client.request<T>('PATCH', path, body, init);
  const del = <T>(path: string, body?: unknown, init?: Init) =>
    client.request<T>('DELETE', path, body, init);

  return {
    // ---- models
    listModels: (init?: Init) => get<ModelsOut>('/v2/models', init),

    // ---- sources
    importSources: (paths: string[]) => post<ImportSourcesOut>('/v2/sources/import', { paths }),
    importFolder: (path: string, options: ImportFolderOptions = {}) =>
      post<ImportFolderOut>('/v2/collections/import-folder', {
        path,
        ...(options.name ? { name: options.name } : {}),
        ...(options.prefer ? { prefer: options.prefer } : {}),
        ...(options.author_from_folder ? { author_from_folder: true } : {}),
      }),
    previewFolder: (path: string, init?: Init) =>
      post<FolderPreview>('/v2/collections/import-folder/preview', { path }, init),
    importDetails: (path: string, options: CatalogOptions = {}) =>
      post<CatalogOut>('/v2/sources/import-details', { path, ...options }),
    estimateSources: (
      sourceIds: string[],
      chunking: Chunking,
      model?: string,
      init?: Init,
      options?: BuildOptions,
    ) =>
      post<EstimateOut>(
        '/v2/sources/estimate',
        {
          source_ids: sourceIds,
          chunking,
          ...(model ? { model } : {}),
          ...(options ? { options } : {}),
        },
        init,
      ),
    getSourceCleanup: (id: string, init?: Init) =>
      get<CleanupOut>(`/v2/sources/${id}/cleanup`, init),
    /** The source's passages as a database would cut them, with `exclusions` (omit for the saved ones) applied. Writes nothing. */
    previewPassages: (
      id: string,
      body: { chunking: Chunking; model?: string; exclusions?: Exclusions | null },
      init?: Init,
    ) => post<PassagePreview>(`/v2/sources/${id}/passages/preview`, body, init),
    getExclusions: (id: string, init?: Init) =>
      get<SaveExclusionsOut>(`/v2/sources/${id}/exclusions`, init),
    saveExclusions: (id: string, exclusions: Exclusions | null) =>
      client.request<SaveExclusionsOut>('PUT', `/v2/sources/${id}/exclusions`, { exclusions }),
    listSources: (q = '', tag = '', init?: Init) =>
      get<SourcesOut>(`/v2/sources${qs({ q, tag })}`, init),
    getSource: (id: string, init?: Init) => get<SourceOut>(`/v2/sources/${id}`, init),
    patchSource: (id: string, fields: SourcePatch) => patch<SourceOut>(`/v2/sources/${id}`, fields),
    relinkSource: (id: string, path: string, acceptChanged = false) =>
      post<SourceOut>(`/v2/sources/${id}/relink`, { path, accept_changed: acceptChanged }),
    verifySource: (id: string) => post<SourceOut>(`/v2/sources/${id}/verify`),
    deleteSource: (id: string) => del<DeleteOut>(`/v2/sources/${id}`),
    getSourceText: (id: string, offset = 0, limit = 4000, init?: Init) =>
      get<SourceTextOut>(`/v2/sources/${id}/text${qs({ offset, limit })}`, init),

    // ---- collections
    listCollections: (init?: Init) => get<CollectionsOut>('/v2/collections', init),
    getCollection: (id: string, init?: Init) => get<CollectionOut>(`/v2/collections/${id}`, init),
    createCollection: (name: string, description = '', tags: string[] = []) =>
      post<CollectionOut>('/v2/collections', { name, description, tags }),
    patchCollection: (id: string, fields: CollectionPatch) =>
      patch<CollectionOut>(`/v2/collections/${id}`, fields),
    deleteCollection: (id: string) => del<DeleteOut>(`/v2/collections/${id}`),
    addCollectionMembers: (id: string, sourceIds: string[]) =>
      post<CollectionOut>(`/v2/collections/${id}/members`, { source_ids: sourceIds }),
    removeCollectionMember: (id: string, sourceId: string) =>
      del<CollectionOut>(`/v2/collections/${id}/members/${sourceId}`),

    // ---- databases and jobs
    listDatabases: (q = '', tag = '', init?: Init) =>
      get<DatabasesOut>(`/v2/databases${qs({ q, tag })}`, init),
    getDatabase: (id: string, init?: Init) => get<DatabaseOut>(`/v2/databases/${id}`, init),
    createDatabase: (body: CreateDatabaseIn) => post<DatabaseJobOut>('/v2/databases', body),
    addToDatabase: (id: string, sourceIds: string[]) =>
      post<DatabaseJobOut>(`/v2/databases/${id}/sources`, { source_ids: sourceIds }),
    getPassageChanges: (id: string, init?: Init) =>
      get<PassageChangesOut>(`/v2/databases/${id}/passage-changes`, init),
    refreshPassages: (id: string, sourceIds?: string[]) =>
      post<DatabaseJobOut>(
        `/v2/databases/${id}/refresh-passages`,
        sourceIds ? { source_ids: sourceIds } : {},
      ),
    embedChanges: (id: string) => post<DatabaseJobOut>(`/v2/databases/${id}/embed-changes`),
    /** Re-embeds the database's passages under other build options. The passages and their ids stay as they are. */
    rebuildDatabase: (id: string, options: BuildOptions) =>
      post<DatabaseJobOut>(`/v2/databases/${id}/rebuild`, { options }),
    patchDatabase: (id: string, fields: DatabasePatch) =>
      patch<DatabaseOut>(`/v2/databases/${id}`, fields),
    deleteDatabase: (id: string) => del<DeleteOut>(`/v2/databases/${id}`),
    getJob: (id: string, init?: Init) => get<JobOut>(`/v2/jobs/${id}`, init),
    cancelJob: (id: string) => del<JobOut>(`/v2/jobs/${id}`),
    listChunks: (dbId: string, offset = 0, limit = 50, init?: Init) =>
      get<ChunkPage>(`/v2/databases/${dbId}/chunks${qs({ offset, limit })}`, init),
    getChunk: (id: string, init?: Init) => get<ChunkOut>(`/v2/chunks/${id}`, init),
    /** `edges: false` skips the nearest-neighbour edges (the engine needs seconds for them on a big database). */
    getMap: (
      dbId: string,
      init?: Init & { edges?: boolean; layout?: MapLayoutRequest; grouping?: MapGrouping },
    ) =>
      get<MapOut>(
        `/v2/databases/${dbId}/map${qs({
          edges: init?.edges === false ? 'false' : undefined,
          layout: init?.layout && init.layout !== 'auto' ? init.layout : undefined,
          grouping: init?.grouping && init.grouping !== 'source' ? init.grouping : undefined,
        })}`,
        init,
      ),
    getRegions: (dbId: string, init?: Init & { grouping?: MapGrouping }) =>
      get<RegionsOut>(
        `/v2/databases/${dbId}/regions${qs({ grouping: init?.grouping && init.grouping !== 'source' ? init.grouping : undefined })}`,
        init,
      ),

    // ---- observe
    /** The database's live sources and their fields (author, tags, every metadata key) for the Filters panel. */
    getFacets: (dbId: string, init?: Init) => get<Facets>(`/v2/databases/${dbId}/facets`, init),
    queryDatabase: (dbId: string, body: QueryIn, init?: Init) =>
      post<QueryRun>(`/v2/databases/${dbId}/query`, body, init),
    /** The words a selection (a region, the filters, a saved group, some passages) uses more than the rest. */
    getKeywords: (dbId: string, body: KeywordsIn, init?: Init) =>
      post<KeywordsOut>(`/v2/databases/${dbId}/keywords`, body, init),
    compare: (cells: CompareCellIn[]) => post<CompareOut>('/v2/compare', { cells }),

    // ---- theme words (3A)
    getThemeVocabulary: (dbId: string, init?: Init) =>
      get<ThemeVocabularyOut>(`/v2/databases/${dbId}/theme-vocabulary`, init),
    /** Embeds the library's distinct words once (a background job: poll it with getJob). */
    buildThemeVocabulary: (dbId: string) => post<JobOut>(`/v2/databases/${dbId}/theme-vocabulary`),
    listThemes: (dbId: string, init?: Init) => get<ThemesOut>(`/v2/databases/${dbId}/themes`, init),
    createTheme: (dbId: string, body: { name: string; spec: Partial<ThemeSpec> }) =>
      post<ThemeOut>(`/v2/databases/${dbId}/themes`, body),
    patchTheme: (id: string, body: { name?: string; spec?: Partial<ThemeSpec> }) =>
      patch<ThemeOut>(`/v2/themes/${id}`, body),
    deleteTheme: (id: string) => del<{ id: string; deleted: boolean }>(`/v2/themes/${id}`),
    getThemeWords: (dbId: string, body: ThemeWordsIn, init?: Init) =>
      post<ThemeWordsOut>(`/v2/databases/${dbId}/theme-words`, body, init),
    getThemeWordPassages: (dbId: string, body: ThemeWordPassagesIn, init?: Init) =>
      post<ThemeWordPassagesOut>(`/v2/databases/${dbId}/theme-words/passages`, body, init),
    getThemeWordBooks: (
      dbId: string,
      body: { theme?: Partial<ThemeSpec>; theme_id?: string; word: string; min_passages?: number },
      init?: Init,
    ) => post<ThemeWordBooksOut>(`/v2/databases/${dbId}/theme-words/books`, body, init),
    getThemeLeaveOneOut: (
      dbId: string,
      body: { theme?: Partial<ThemeSpec>; theme_id?: string; chunk_id: string },
      init?: Init,
    ) => post<ThemeLeaveOneOutOut>(`/v2/databases/${dbId}/theme-words/leave-one-out`, body, init),
    getThemeAxisWords: (dbId: string, body: ThemeAxisWordsIn, init?: Init) =>
      post<ThemeAxisWordsOut>(`/v2/databases/${dbId}/theme-words/axis`, body, init),

    // ---- paragraph groups
    createGroup: (body: CreateGroupIn) => post<GroupOut>('/v2/groups', body),
    listGroups: (dbId = '', init?: Init) =>
      get<GroupsOut>(`/v2/groups${qs({ db_id: dbId })}`, init),
    getGroup: (id: string, init?: Init) => get<GroupOut>(`/v2/groups/${id}`, init),
    patchGroup: (id: string, fields: GroupPatch) => patch<GroupOut>(`/v2/groups/${id}`, fields),
    deleteGroup: (id: string) => del<DeleteOut>(`/v2/groups/${id}`),
    groupLexicon: (id: string, init?: Init) => get<LexiconOut>(`/v2/groups/${id}/lexicon`, init),

    // ---- saved labels
    listLabels: (dbId: string, init?: Init) => get<LabelsOut>(`/v2/databases/${dbId}/labels`, init),
    createLabel: (dbId: string, body: CreateLabelIn) =>
      post<LabelOut>(`/v2/databases/${dbId}/labels`, body),
    getLabel: (id: string, init?: Init) => get<LabelOut>(`/v2/labels/${id}`, init),
    patchLabel: (id: string, fields: LabelPatch) => patch<LabelOut>(`/v2/labels/${id}`, fields),
    deleteLabel: (id: string) => del<DeleteOut>(`/v2/labels/${id}`),
    labelScores: (id: string, init?: Init) => get<LabelScoresOut>(`/v2/labels/${id}/scores`, init),

    // ---- texts and variants
    createText: (body: CreateTextIn) => post<TextOut>('/v2/texts', body),
    importTextsFolder: (path: string, preview = false) =>
      post<TextsFolderOut>('/v2/texts/import-folder', preview ? { path, preview: true } : { path }),
    listTexts: (q = '', tag = '', init?: Init) => get<TextsOut>(`/v2/texts${qs({ q, tag })}`, init),
    getText: (id: string, init?: Init) => get<TextDetailOut>(`/v2/texts/${id}`, init),
    patchText: (id: string, fields: TextPatch) => patch<TextDetailOut>(`/v2/texts/${id}`, fields),
    deleteText: (id: string) => del<DeleteOut>(`/v2/texts/${id}`),
    createVariant: (textId: string, body: CreateVariantIn = {}) =>
      post<VariantOut>(`/v2/texts/${textId}/variants`, body),
    getVariant: (id: string, init?: Init) => get<VariantOut>(`/v2/variants/${id}`, init),
    /**
     * The variant as it was right after revision `revision` (text, page breaks, formatting, marks). 422 `invalid_request`
     * for a malformed number, 404 `revision_not_found` when the variant never reached it.
     */
    getVariantAt: (id: string, revision: number, init?: Init) =>
      get<VariantOut>(`/v2/variants/${id}${qs({ revision })}`, init),
    patchVariant: (id: string, fields: VariantPatch) =>
      patch<VariantOut>(`/v2/variants/${id}`, fields),
    deleteVariant: (id: string) => del<DeleteOut>(`/v2/variants/${id}`),
    tagVariant: (id: string) => post<TagOut>(`/v2/variants/${id}/tag`),
    cycleVariant: (id: string, body: CycleVariantIn) =>
      post<CycleOut>(`/v2/variants/${id}/cycle`, body),
    editVariant: (id: string, body: EditVariantIn) =>
      post<ChangedOut>(`/v2/variants/${id}/edit`, body),
    setPageBreaks: (id: string, expectedRevision: number, offsets: number[]) =>
      post<ChangedOut>(`/v2/variants/${id}/page-breaks`, {
        expected_revision: expectedRevision,
        offsets,
      }),
    variantChanges: (id: string, init?: Init) =>
      get<ChangesOut>(`/v2/variants/${id}/changes`, init),
    redoVariant: (id: string, expectedRevision?: number) =>
      post<ChangedOut>(
        `/v2/variants/${id}/redo`,
        expectedRevision === undefined ? {} : { expected_revision: expectedRevision },
      ),
    undoVariant: (id: string, expectedRevision?: number) =>
      post<ChangedOut>(
        `/v2/variants/${id}/undo`,
        expectedRevision === undefined ? {} : { expected_revision: expectedRevision },
      ),

    // ---- projects
    listProjects: (init?: Init) => get<ProjectsOut>('/v2/projects', init),
    getProject: (id: string, init?: Init) => get<ProjectOut>(`/v2/projects/${id}`, init),
    createProject: (name: string, description = '', tags: string[] = []) =>
      post<ProjectOut>('/v2/projects', { name, description, tags }),
    patchProject: (id: string, fields: ProjectPatch) =>
      patch<ProjectOut>(`/v2/projects/${id}`, fields),
    deleteProject: (id: string) => del<DeleteOut>(`/v2/projects/${id}`),
    addProjectItem: (projectId: string, itemKind: ProjectItemKind, itemId: string) =>
      post<ProjectOut>(`/v2/projects/${projectId}/items`, { item_kind: itemKind, item_id: itemId }),
    /** Adds many items in one request; items already in the project count as done. */
    addProjectItems: (projectId: string, items: readonly { kind: ProjectItemKind; id: string }[]) =>
      post<ProjectBulkOut>(`/v2/projects/${projectId}/items/bulk`, {
        items: items.map((i) => ({ item_kind: i.kind, item_id: i.id })),
      }),
    removeProjectItem: (projectId: string, itemKind: ProjectItemKind, itemId: string) =>
      del<ProjectOut>(`/v2/projects/${projectId}/items`, { item_kind: itemKind, item_id: itemId }),

    // ---- zines
    listZines: (q = '', init?: Init) => get<ZinesOut>(`/v2/zines${qs({ q })}`, init),
    /** Every zine is a version-2 (freeform) zine; the engine refuses `version: 1`. */
    createZine: (body: CreateZineIn) => post<ZineOut>('/v2/zines', { version: 2, ...body }),
    getZine: (id: string, init?: Init) => get<ZineOut>(`/v2/zines/${id}`, init),
    patchZine: (id: string, fields: ZinePatch) => patch<ZineOut>(`/v2/zines/${id}`, fields),
    deleteZine: (id: string) => del<DeleteOut>(`/v2/zines/${id}`),
    addZineAsset: (id: string, path: string) =>
      post<ZineAssetOut>(`/v2/zines/${id}/assets`, { path }),
    listZineExports: (id: string, init?: Init) =>
      get<ZineExportsOut>(`/v2/zines/${id}/exports`, init),

    // ---- trash
    listTrash: (init?: Init) => get<TrashOut>('/v2/trash', init),
    restoreTrash: (kind: TrashKind, id: string) =>
      post<RestoreOut>(`/v2/trash/${kind}/${id}/restore`),
    /** Moves many items to the Trash, or restores them, in one request. A result for every item. */
    trashBulk: (action: 'delete' | 'restore', items: readonly { kind: TrashKind; id: string }[]) =>
      post<TrashBulkOut>('/v2/trash/bulk', { action, items }),
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
