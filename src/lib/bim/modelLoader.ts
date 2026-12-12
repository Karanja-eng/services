export interface LoaderDeps<M> {
  load(path: string): Promise<M>;
  dispose(model: M): Promise<void>;
  /** Runs once per successful swap. isFirst is true when nothing was loaded before. */
  onSwap(model: M, isFirst: boolean): Promise<void>;
}

/**
 * Same path: no reload. Concurrent calls are queued, so two parses never overlap.
 * A request superseded while queued is skipped. A failed load keeps the old model.
 */
export function createModelLoader<M>(deps: LoaderDeps<M>) {
  let current: { path: string; model: M } | null = null;
  let wanted: string | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  return {
    get model(): M | null {
      return current?.model ?? null;
    },
    isLoaded: (path: string) => current?.path === path,
    request(path: string): Promise<M | null> {
      wanted = path;
      const run = queue.then(async () => {
        if (wanted !== path) return current?.model ?? null;
        if (current?.path === path) return current.model;
        const model = await deps.load(path);
        const previous = current;
        current = { path, model };
        if (previous) await deps.dispose(previous.model);
        await deps.onSwap(model, !previous);
        return model;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
