import { pageBuildVersion } from "@/build-version";
import { domainEvents } from "@/domain/events";
import { clearServerCopies } from "./clear-server-copies";
import { metadataCache } from "./index";
import { registerMetadataCacheHandlers } from "./handlers";

// Не начинается с STORAGE_PREFIX: metadataCache принял бы отметку за раздел хранилища.
const COPIES_VERSION_KEY = "librarium_cache_build_version";

let installed = false;

function clearCopiesOfOtherVersion(): void {
  const version = pageBuildVersion();
  if (!version || sessionStorage.getItem(COPIES_VERSION_KEY) === version) return;
  clearServerCopies();
  sessionStorage.setItem(COPIES_VERSION_KEY, version);
}

export function installMetadataCacheHandlersForApp(): void {
  if (installed) return;
  clearCopiesOfOtherVersion();
  registerMetadataCacheHandlers(metadataCache, domainEvents);
  installed = true;
}
