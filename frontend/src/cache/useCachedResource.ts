import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { NotFoundError } from "@/api/errors";
import type { BookListContext } from "@/domain/read-models";
import type { MetadataCacheStore } from "./store";

export type CachedResourceResult<T> = {
  data: T | undefined;
  loading: boolean;
  error: Error | undefined;
  /** Того, что загружали, нет: удалено (в том числе на другом устройстве) или номер в адресе негодный. */
  notFound: boolean;
  /** Сбой: сервер или сеть. Отдельно от notFound, иначе читатель ждал бы восстановления удалённого. */
  loadError: Error | undefined;
};

export type CachedResourceOptions = {
  context?: BookListContext;
};

/**
 * Загрузка по номеру из адреса страницы: негодный номер (NaN) — «такого нет», сервер не спрашивается.
 * `missing` — что сказать человеку там, где причина показывается текстом.
 */
export function loadById<T>(id: number, load: () => Promise<T>, missing = "Не найдено"): Promise<T> {
  return Number.isNaN(id) ? Promise.reject(new NotFoundError(404, missing)) : load();
}

export function useCachedResource<T>(
  store: MetadataCacheStore,
  namespace: string,
  cacheKey: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  options: CachedResourceOptions = {},
): CachedResourceResult<T> {
  const resourceId = `${namespace}\u0000${cacheKey}`;
  const fetcherRef = useRef(fetcher);
  const contextRef = useRef(options.context);

  useEffect(() => {
    fetcherRef.current = fetcher;
    contextRef.current = options.context;
  });

  const subscribe = useMemo(
    () => (handler: () => void) => store.subscribe(namespace, handler),
    [store, namespace],
  );
  const data = useSyncExternalStore(
    subscribe,
    () => store.get<T>(namespace, cacheKey),
    () => store.get<T>(namespace, cacheKey),
  );
  const invalidationVersion = useSyncExternalStore(
    subscribe,
    () => store.invalidationVersion(namespace),
    () => store.invalidationVersion(namespace),
  );
  const [errorState, setErrorState] = useState<{ resourceId: string; error: Error } | undefined>(undefined);

  useEffect(() => {
    if (data !== undefined) return undefined;
    const controller = new AbortController();
    const startedAtInvalidationVersion = store.invalidationVersion(namespace);
    setErrorState(undefined);
    fetcherRef.current(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted && store.invalidationVersion(namespace) === startedAtInvalidationVersion) {
          store.set(namespace, cacheKey, value, { context: contextRef.current });
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        if (caught instanceof Error && caught.name === "AbortError") return;
        setErrorState({
          resourceId,
          error: caught instanceof Error ? caught : new Error(String(caught)),
        });
      });
    return () => controller.abort();
  }, [store, namespace, cacheKey, resourceId, data, invalidationVersion]);

  const error = data === undefined && errorState?.resourceId === resourceId ? errorState.error : undefined;
  const notFound = error instanceof NotFoundError;
  return { data, loading: data === undefined && !error, error, notFound, loadError: notFound ? undefined : error };
}
