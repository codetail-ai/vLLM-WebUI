export interface ArgRow {
  flag: string;
  value: string;
}

export type FlagValueSpec =
  | { kind: "enum"; options: string[] }
  | { kind: "bool" }
  | { kind: "int" }
  | { kind: "text"; placeholder?: string };

export interface FlagCatalogEntry {
  flag: string;
  descriptionKey: string;
  value: FlagValueSpec;
}

export const CATALOG_VLLM_VERSION = "0.25.0";

export const RESERVED_FLAGS = new Set<string>([
  "--model",
  "--host",
  "--port",
  "--served-model-name",
  "--api-key",
  "--max-model-len",
  "--gpu-memory-utilization",
]);

export const VLLM_FLAG_CATALOG: FlagCatalogEntry[] = [
  {
    flag: "--dtype",
    descriptionKey: "flags.dtype",
    value: { kind: "enum", options: ["auto", "float16", "bfloat16", "float32"] },
  },
  {
    flag: "--quantization",
    descriptionKey: "flags.quantization",
    value: { kind: "enum", options: ["awq", "gptq", "fp8", "awq_marlin", "gptq_marlin"] },
  },
  {
    flag: "--kv-cache-dtype",
    descriptionKey: "flags.kv_cache_dtype",
    value: { kind: "enum", options: ["auto", "fp8"] },
  },
  {
    flag: "--enforce-eager",
    descriptionKey: "flags.enforce_eager",
    value: { kind: "bool" },
  },
  {
    flag: "--tensor-parallel-size",
    descriptionKey: "flags.tensor_parallel_size",
    value: { kind: "int" },
  },
  {
    flag: "--max-num-seqs",
    descriptionKey: "flags.max_num_seqs",
    value: { kind: "int" },
  },
];

export function catalogFor(flag: string): FlagCatalogEntry | undefined {
  return VLLM_FLAG_CATALOG.find((entry) => entry.flag === flag);
}

const NEEDS_QUOTE = /[\s'"\\]/;
const ALREADY_QUOTED = /^(?:'[^']*'|"[^"\\]*")$/;
const FLAG = /^--|^-[A-Za-z]/;
const TOKEN = /(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\])+/g;
const TOKEN_PART = /'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])/g;

function quoteArg(arg: string): string {
  return NEEDS_QUOTE.test(arg) ? `'${arg.replaceAll("'", `'"'"'`)}'` : arg;
}

function unquoteToken(token: string): string {
  return token.replace(
    TOKEN_PART,
    (_, single?: string, double?: string, escaped?: string) =>
      single ?? double?.replace(/\\(["\\])/g, "$1") ?? escaped ?? "",
  );
}

function splitArgs(raw: string): string[] {
  return (raw.match(TOKEN) ?? []).map(unquoteToken).flatMap((token) => {
    const inline = /^(--?[^=\s]+)=([^-][\s\S]*)$/.exec(token);
    return inline && NEEDS_QUOTE.test(inline[2]) ? [inline[1], inline[2]] : [token];
  });
}

export function joinArgs(args: string[]): string {
  return args.map(quoteArg).join(" ");
}

export function parseArgs(raw: string): ArgRow[] {
  const tokens = splitArgs(raw);
  const rows: ArgRow[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const next = tokens[i + 1];
    if (FLAG.test(tokens[i]) && next !== undefined && !FLAG.test(next)) {
      rows.push({ flag: tokens[i], value: next });
      i += 1;
    } else {
      rows.push({ flag: tokens[i], value: "" });
    }
  }
  return rows;
}

export function serializeArgs(rows: ArgRow[]): string {
  const out: string[] = [];
  for (const { flag, value } of rows) {
    if (!flag.trim()) continue;
    const name = FLAG.test(flag) || ALREADY_QUOTED.test(flag) ? flag : quoteArg(flag.trim());
    if (value.trim() === "") {
      out.push(name);
    } else {
      out.push(name, ALREADY_QUOTED.test(value) ? value : quoteArg(value));
    }
  }
  return out.join(" ");
}
