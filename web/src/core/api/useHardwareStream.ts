import { useEffect, useState } from "react";
import { hardwareStreamUrl, type HardwareInfo } from "./hardware";

export function useHardwareStream(): HardwareInfo | null {
  const [live, setLive] = useState<HardwareInfo | null>(null);

  useEffect(() => {
    const source = new EventSource(hardwareStreamUrl);
    source.onmessage = (event) => {
      try {
        setLive(JSON.parse(event.data) as HardwareInfo);
      } catch {
      }
    };
    source.onerror = () => setLive(null);
    return () => source.close();
  }, []);

  return live;
}
