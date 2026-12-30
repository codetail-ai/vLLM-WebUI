import { useEffect, useState } from "react";
import {
  BENCHMARK_ACTIVE_STATUSES,
  benchmarkStreamUrl,
  type BenchmarkRunDetail,
} from "./benchmarks";

export function useBenchmarkStream(id: string | null): BenchmarkRunDetail | null {
  const [live, setLive] = useState<BenchmarkRunDetail | null>(null);

  useEffect(() => {
    setLive(null);
    if (id === null) return;
    const source = new EventSource(benchmarkStreamUrl(id));
    source.onmessage = (event) => {
      const parsed = JSON.parse(event.data) as BenchmarkRunDetail;
      setLive(parsed);
      if (!BENCHMARK_ACTIVE_STATUSES.includes(parsed.status)) source.close();
    };
    return () => source.close();
  }, [id]);

  return live !== null && live.id === id ? live : null;
}
