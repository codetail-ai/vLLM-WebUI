export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 5, 10].find((m) => m * pow >= max) ?? 10) * pow;
}

export function segments(
  points: (readonly [number, number] | null)[],
): { paths: string[]; dots: (readonly [number, number])[] } {
  const paths: string[] = [];
  const dots: (readonly [number, number])[] = [];
  let run: (readonly [number, number])[] = [];
  const flush = () => {
    if (run.length === 1) dots.push(run[0]);
    else if (run.length > 1) paths.push(run.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(""));
    run = [];
  };
  for (const p of points) {
    if (p === null) flush();
    else run.push(p);
  }
  flush();
  return { paths, dots };
}
