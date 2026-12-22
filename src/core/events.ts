type Handler<T> = (payload: T) => void;

export class EventBus<TMap extends object> {
  private listeners = new Map<keyof TMap, Set<Handler<unknown>>>();

  on<K extends keyof TMap>(event: K, handler: Handler<TMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<unknown>);
    return () => this.off(event, handler);
  }

  off<K extends keyof TMap>(event: K, handler: Handler<TMap[K]>): void {
    this.listeners.get(event)?.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof TMap>(event: K, payload: TMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      (handler as Handler<TMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
