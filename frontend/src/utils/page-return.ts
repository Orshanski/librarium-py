/** Зовёт `handler` каждый раз, когда страница снова становится видна; возвращает отписку. */
export function onPageReturn(handler: () => void): () => void {
  const listener = () => {
    if (document.visibilityState === "visible") handler();
  };
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}
