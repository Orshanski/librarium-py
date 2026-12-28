import { useEffect, useMemo, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { domainEvents } from "@/domain/events";
import { loadById, metadataCache, useCachedResource } from "@/cache";
import { tagScrollContext } from "@/scroll/contexts";
import { useScrollRestore } from "./useScrollRestore";
import { usePathnameWithSearch } from "./usePathnameWithSearch";
import { useOfflineBookIds } from "./useOfflineBookIds";
import { getTag } from "@/api/endpoints/tags";
import type { TagSummary } from "@/api/endpoints/tags";
import { SORT_CONFIG } from "@/config/sort";
import { useFilterParams } from "./useFilterParams";
import type { FilterKey, SelectedFilters } from "@/api/filter-types";
import { selectedToApiParams } from "@/api/filter-params";
import type { Book } from "@/types";

const EMPTY_BOOKS: Book[] = [];

export interface UseTagPageResult {
  tagId: number;
  tag: TagSummary | null;
  books: Book[];
  loading: boolean;
  notFound: boolean;
  loadError: Error | undefined;
  pathnameWithSearch: string;
  sort: string;
  selected: SelectedFilters;
  offlineBookIds: ReadonlySet<number>;
  navigateAfterDelete: () => void;
  onSelectionChange: (key: FilterKey, values: string[]) => void;
  clearAllFilters: () => void;
  handleSortChange: (newSort: string) => void;
}

export function useTagPage(): UseTagPageResult {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const tagId = Number(id);
  const pathnameWithSearch = usePathnameWithSearch();

  const sort = searchParams.get("sort") ?? SORT_CONFIG.tag.default;
  const authorIds = useMemo(() => searchParams.getAll("authorIds"), [searchParams]);
  const seriesIds = useMemo(() => searchParams.getAll("seriesIds"), [searchParams]);
  const languages = useMemo(() => searchParams.getAll("language"), [searchParams]);
  // Жанр живёт в пути, а не в фильтрах, поэтому базовый путь включает его id:
  // сброс фильтров оставляет страницу на своём жанре.
  const { selected, onSelectionChange, clearAllFilters, updateParams } = useFilterParams(`/tags/${tagId}`);

  const scrollContext = useMemo(
    () => tagScrollContext({
      key: pathnameWithSearch,
      tagId,
      sort,
      authorIds,
      seriesIds,
      languages,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pathnameWithSearch, tagId, sort, authorIds, seriesIds, languages],
  );

  const tagResource = useCachedResource(
    metadataCache,
    `tag/${tagId}`,
    pathnameWithSearch,
    (signal) => loadById(tagId, () => getTag(tagId, { ...selectedToApiParams(selected), sort }, signal)),
    { context: scrollContext },
  );

  const tag: TagSummary | null = tagResource.data?.tag ?? null;
  const books: Book[] = tagResource.data?.books ?? EMPTY_BOOKS;
  const { loading, notFound, loadError } = tagResource;

  useScrollRestore(!loading, scrollContext);

  // Подписки на tagMerged/tagDeleted покрывают и локальный, и удалённый (SSE) сценарий.
  // Инвариант порядка: handler из registerMetadataCacheHandlers зарегистрирован первым, наша
  // подписка — позже; Set обходится в порядке регистрации; store.invalidate синхронен,
  // React-рендер от useCachedResource асинхронный → navigate уходит до возврата страницы
  // в состояние «Жанр не найден». Если этот порядок изменится, инвариант сломается.
  useEffect(() => {
    const unsubscribeMerged = domainEvents.subscribe("tagMerged", (payload) => {
      if (payload.sourceId === tagId) {
        navigate(`/tags/${payload.targetId}`);
      }
    });
    const unsubscribeDeleted = domainEvents.subscribe("tagDeleted", (payload) => {
      if (payload.tagId === tagId) {
        navigate("/tags");
      }
    });
    return () => {
      unsubscribeMerged();
      unsubscribeDeleted();
    };
  }, [tagId, navigate]);

  const navigateAfterDelete = useCallback(() => {
    navigate("/tags");
  }, [navigate]);

  const handleSortChange = useCallback((newSort: string) => {
    updateParams({ sort: [newSort] });
  }, [updateParams]);

  const offlineBookIds = useOfflineBookIds();

  return {
    tagId,
    tag,
    books,
    loading,
    notFound,
    loadError,
    pathnameWithSearch,
    sort,
    selected,
    offlineBookIds,
    navigateAfterDelete,
    onSelectionChange,
    clearAllFilters,
    handleSortChange,
  };
}
