const SHELL_SAFE_ARGUMENT = /^[A-Za-z0-9_\-./:=,@+%]+$/;

function quote(arg: string): string {
  return SHELL_SAFE_ARGUMENT.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
}

export function formatStartupCommand(argv: string[]): string {
  return argv
    .map((arg, i) => {
      if (i === 0) return quote(arg);
      return arg.startsWith("--") ? ` \\\n  ${quote(arg)}` : ` ${quote(arg)}`;
    })
    .join("");
}
