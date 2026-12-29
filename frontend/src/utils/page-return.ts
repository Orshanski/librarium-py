/** Зовёт `handler` каждый раз, когда страница снова становится видна; возвращает отписку. */
export function onPageReturn(handler: () => void, doc: Document = document): () => void {
  const listener = () => {
    if (doc.visibilityState === "visible") handler();
  };
  doc.addEventListener("visibilitychange", listener);
  return () => doc.removeEventListener("visibilitychange", listener);
}
