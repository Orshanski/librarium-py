import { writeScrollEntries } from "@/scroll/list-scroll-validity";
import { metadataCache } from "./index";

/** Места прокрутки стираются вместе с копиями: список загрузится заново и будет короче. */
export function clearServerCopies(): void {
  metadataCache.clear();
  writeScrollEntries([]);
}
