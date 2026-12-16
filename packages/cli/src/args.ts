export type FlagValue = string | true;

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, FlagValue>;
}

const BOOLEAN_FLAGS = new Set([
  "json",
  "raw",
  "help",
  "version",
  "global",
  "full",
  "clear",
  "share",
]);

export class ArgParseError extends Error {}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, FlagValue> = {};
  let index = 0;
  while (index < argv.length) {
    const token = argv[index];
    if (token === undefined) break;
    index += 1;
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const body = token.slice(2);
    if (body.length === 0) throw new ArgParseError("空参数 '--'");
    const eq = body.indexOf("=");
    if (eq >= 0) {
      const key = body.slice(0, eq);
      flags[key] = body.slice(eq + 1);
      continue;
    }
    if (BOOLEAN_FLAGS.has(body)) {
      flags[body] = true;
      continue;
    }
    const next = argv[index];
    if (next === undefined || next.startsWith("--")) {
      throw new ArgParseError(`参数 --${body} 缺少取值`);
    }
    flags[body] = next;
    index += 1;
  }
  return { positionals, flags };
}

export function flagString(args: ParsedArgs, name: string): string | undefined {
  const value = args.flags[name];
  return typeof value === "string" ? value : undefined;
}

export function flagBool(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === true;
}
