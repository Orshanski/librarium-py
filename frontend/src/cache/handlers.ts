import { domainEvents } from "@/domain/events";
import type { DomainEventMap } from "@/domain/events";
import type { MetadataCacheStore } from "./store";

type EventBus = typeof domainEvents;

const FILTER_OPTION_NAMESPACES = [
  "filter-options/authors",
  "filter-options/series",
  "filter-options/tags",
  "filter-options/languages",
];

export function registerMetadataCacheHandlers(store: MetadataCacheStore, bus: EventBus): () => void {
  const unsubscribers = [
    bus.subscribe("bookUpdated", (payload: DomainEventMap["bookUpdated"]) => {
      store.applyBookUpdate(payload);
      // Проводной detail чищен от user-полей, поэтому применяется только
      // слиянием в уже кэшированную запись (rating/isRead переживают
      // событие); создавать запись из события нельзя — она подавила бы
      // первый честный запрос страницы.
      const namespace = `book/${payload.book.id}`;
      const cached = payload.detail
        ? store.get<{ book?: unknown } & Record<string, unknown>>(namespace, "detail")
        : undefined;
      if (payload.detail && isCachedBookDetailFor(cached, payload.book.id)) {
        store.set(namespace, "detail", {
          ...payload.detail,
          book: { ...cached.book, ...payload.detail.book },
        });
      } else {
        store.invalidate(namespace);
      }
      if (payload.changedFields.includes("publisher")) {
        invalidatePublisherOptionsAfterPublisherChange(store);
      }
      if (payload.changedFields.some((field) => ["authors", "series", "tags", "language"].includes(field))) {
        invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
      }
      invalidatePagesWithRefsOfBook(store, payload);
    }),
    bus.subscribe("bookCreated", () => {
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
      invalidatePublisherOptionsAfterPublisherChange(store);
    }),
    bus.subscribe("bookDeleted", (payload) => {
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
      store.invalidate(`book/${payload.bookId}`);
      invalidatePublisherOptionsAfterPublisherChange(store);
      invalidateShelfMembershipViewsAfterBookDelete(store, payload.bookId);
    }),
    bus.subscribe("shelfMembershipChanged", (payload) => {
      store.applyShelfMembershipChange(payload);
      store.invalidate(`book-shelves/${payload.bookId}`);
      store.invalidate("shelves");
    }),
    bus.subscribe("authorRenamed", (payload) => {
      store.applyAuthorRename(payload);
    }),
    bus.subscribe("authorMerged", (payload) => {
      store.invalidate(`author/${payload.targetId}`);
      store.invalidate(`author/${payload.sourceId}`);
      invalidateBookDetailsAfterStructuralEntityChange(store);
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
    }),
    bus.subscribe("authorDeleted", (payload) => {
      store.invalidate(`author/${payload.authorId}`);
      invalidateBookDetailsAfterStructuralEntityChange(store);
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
    }),
    bus.subscribe("seriesRenamed", (payload) => {
      store.applySeriesRename(payload);
    }),
    bus.subscribe("seriesMerged", (payload) => {
      store.invalidate(`series/${payload.targetId}`);
      store.invalidate(`series/${payload.sourceId}`);
      invalidateBookDetailsAfterStructuralEntityChange(store);
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
    }),
    bus.subscribe("seriesDeleted", (payload) => {
      store.invalidate(`series/${payload.seriesId}`);
      invalidateBookDetailsAfterStructuralEntityChange(store);
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
    }),
    bus.subscribe("tagRenamed", (payload) => {
      store.applyTagRename(payload);
    }),
    bus.subscribe("tagMerged", (payload) => {
      store.invalidate(`tag/${payload.targetId}`);
      store.invalidate(`tag/${payload.sourceId}`);
      invalidateBookDetailsAfterStructuralEntityChange(store);
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
    }),
    bus.subscribe("tagDeleted", (payload) => {
      store.invalidate(`tag/${payload.tagId}`);
      invalidateBookDetailsAfterStructuralEntityChange(store);
      store.invalidateBookLists();
      invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
    }),
    bus.subscribe("shelfCreated", () => {
      store.invalidate("shelves");
    }),
    bus.subscribe("shelfRenamed", (payload) => {
      store.invalidate("shelves");
      store.applyShelfRename(payload);
    }),
    bus.subscribe("shelfDeleted", (payload) => {
      store.invalidate("shelves");
      store.invalidate(`shelf/${payload.shelfId}`);
      store.invalidateBookLists();
      store.invalidateNamespacePrefix("book-shelves/");
    }),
    bus.subscribe("bookRatingChanged", (payload) => {
      // applyBookUpdate проходит по всем книгосписковым entries; для записей с
      // source=shelf-best классификатор classifyBookUpdateForBookList помечает
      // изменение rating как структурное и удаляет entry. Отдельная инвалидация
      // фиксированного ключа shelf/best не нужна — туда никто не пишет.
      store.applyBookUpdate({ book: { id: payload.bookId, rating: payload.rating }, changedFields: ["rating"] });
      patchCachedBookDetail(store, payload.bookId, { rating: payload.rating });
    }),
    bus.subscribe("bookReadChanged", (payload) => {
      // Аналогично: source=shelf-reading-now + изменение read — структурное
      // удаление через applyBookUpdate. Фиксированный shelf/reading-now мёртв.
      store.applyBookUpdate({ book: { id: payload.bookId, isRead: payload.isRead }, changedFields: ["read"] });
      patchCachedBookDetail(store, payload.bookId, { isRead: payload.isRead });
    }),
    bus.subscribe("bookHiddenChanged", (payload) => {
      store.invalidate(`book/${payload.bookId}`);
      invalidateUserFilteredMetadataViewsAfterHiddenChange(store);
    }),
    bus.subscribe("readingProgressChanged", (payload) => {
      store.applyReadingProgressChange(payload);
    }),
  ];

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}

function invalidateUserFilteredMetadataViewsAfterBookStructureChange(store: MetadataCacheStore): void {
  store.invalidate("authors");
  store.invalidate("series");
  store.invalidate("tags");
  for (const namespace of FILTER_OPTION_NAMESPACES) {
    store.invalidate(namespace);
  }
}

/** На странице автора — жанры всех его книг, на странице серии — авторы всех её книг: их собирает сервер. */
function invalidatePagesWithRefsOfBook(
  store: MetadataCacheStore,
  { changedFields, detail }: DomainEventMap["bookUpdated"],
): void {
  if (!detail) return;
  if (changedFields.includes("tags")) {
    for (const author of detail.book.authors) store.invalidate(`author/${author.id}`);
  }
  if (changedFields.includes("authors") && detail.book.series) {
    store.invalidate(`series/${detail.book.series.id}`);
  }
}

function invalidateBookDetailsAfterStructuralEntityChange(store: MetadataCacheStore): void {
  store.invalidateNamespacePrefix("book/");
}

function invalidatePublisherOptionsAfterPublisherChange(store: MetadataCacheStore): void {
  store.invalidate("publishers");
}

function invalidateUserFilteredMetadataViewsAfterHiddenChange(store: MetadataCacheStore): void {
  store.invalidateBookLists();
  invalidateUserFilteredMetadataViewsAfterBookStructureChange(store);
}

function invalidateShelfMembershipViewsAfterBookDelete(store: MetadataCacheStore, bookId: number): void {
  store.invalidate("shelves");
  store.invalidate(`book-shelves/${bookId}`);
}

function patchCachedBookDetail(
  store: MetadataCacheStore,
  bookId: number,
  patch: Record<string, unknown>,
): void {
  const namespace = `book/${bookId}`;
  const detail = store.get<{ book?: unknown } & Record<string, unknown>>(namespace, "detail");
  if (!isCachedBookDetailFor(detail, bookId)) return;
  store.set(namespace, "detail", {
    ...detail,
    book: { ...detail.book, ...patch },
  });
}

function isCachedBookDetailFor(
  detail: ({ book?: unknown } & Record<string, unknown>) | undefined,
  bookId: number,
): detail is { book: { id: number } & Record<string, unknown> } & Record<string, unknown> {
  return typeof detail === "object"
    && detail !== null
    && typeof detail.book === "object"
    && detail.book !== null
    && (detail.book as { id?: unknown }).id === bookId;
}
