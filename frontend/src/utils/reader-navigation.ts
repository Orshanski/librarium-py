import type { ReaderNavigationRequest } from "../types/reader-handle";
import type { ReaderViewElement } from "../types/reader-foliate";

interface NavigationControllerCallbacks {
  onReady: () => void;
  isDisposed: () => boolean;
}

export interface NavigationController {
  enqueueNavigation: (
    task: () => Promise<void>,
    options?: { allowDuringInit?: boolean },
  ) => Promise<void>;
  performNavigation: (request: ReaderNavigationRequest) => Promise<void>;
  setInteractive: () => void;
  setContentLoaded: () => void;
  isInteractive: () => boolean;
  isRestoring: () => boolean;
}

export function createNavigationController(
  view: ReaderViewElement,
  callbacks: NavigationControllerCallbacks,
): NavigationController {
  let interactive = false;
  let contentLoaded = false;
  let readyNotified = false;
  let restoring = false;
  let queue: Promise<void> = Promise.resolve();

  const notifyReady = () => {
    if (!contentLoaded || !interactive || readyNotified) return;
    readyNotified = true;
    callbacks.onReady();
  };

  const enqueueNavigation = (
    task: () => Promise<void>,
    options?: { allowDuringInit?: boolean },
  ): Promise<void> => {
    const { allowDuringInit = false } = options ?? {};
    const run = async () => {
      if (callbacks.isDisposed()) return;
      if (!allowDuringInit && !interactive) return;
      try {
        await task();
      } finally {
        notifyReady();
      }
    };
    queue = queue
      .catch((err) => {
        if (location.hostname === "localhost") {
          console.error("[reader] navigation failed:", err);
        }
      })
      .then(run);
    return queue;
  };

  const performNavigation = (request: ReaderNavigationRequest): Promise<void> => {
    const { allowDuringInit } = request;
    if (request.type === "restore") {
      return enqueueNavigation(async () => {
        restoring = true;
        try {
          await view.goTo(request.target);
        } finally {
          restoring = false;
        }
      }, { allowDuringInit });
    }
    if (request.type === "goTo") {
      return enqueueNavigation(() => view.goTo(request.target), { allowDuringInit });
    }
    if (request.type === "prev") {
      return enqueueNavigation(() => view.prev(), { allowDuringInit });
    }
    return enqueueNavigation(() => view.next(), { allowDuringInit });
  };

  return {
    enqueueNavigation,
    performNavigation,
    setInteractive: () => { interactive = true; notifyReady(); },
    setContentLoaded: () => { contentLoaded = true; notifyReady(); },
    isInteractive: () => interactive,
    isRestoring: () => restoring,
  };
}
