/**
 * Очередь отправок на сервер: одновременно идёт одна, а всё поставленное за это время сливается по ключу
 * в одну следующую. `push` сам берёт свежие данные и отвечает, удалась ли отправка: после неудачи
 * поставленное за это время по тому же ключу отбрасывается, а не повторяется сразу.
 */
export function createPushQueue<K>() {
  const waiting = new Set<K>();
  let tail: Promise<void> = Promise.resolve();

  return function enqueue(key: K, push: (key: K) => Promise<boolean>): Promise<void> {
    waiting.add(key);
    const next = tail.then(async () => {
      const keys = [...waiting];
      waiting.clear();
      for (const waitingKey of keys) {
        if (!(await push(waitingKey))) waiting.delete(waitingKey);
      }
    });
    tail = next.catch(() => {});
    return next;
  };
}
