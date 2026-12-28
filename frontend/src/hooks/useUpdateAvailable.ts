import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { fetchStatic } from "@/api/client";
import { pageBuildVersion } from "@/build-version";

export function useUpdateAvailable(): [boolean, () => void] {
  const [available, setAvailable] = useState(false);
  const location = useLocation();

  useEffect(() => {
    const buildVersion = pageBuildVersion();
    if (!buildVersion) return;

    fetchStatic("/version.txt", { cache: "no-store" })
      .then((serverVersion) => {
        if (serverVersion.trim() !== buildVersion) {
          setAvailable(true);
        }
      })
      .catch(() => {});
  }, [location.pathname]);

  const reload = () => {
    globalThis.location.reload();
  };

  return [available, reload];
}
