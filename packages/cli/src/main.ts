import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { isCtxpackError, parseBudget, type PackFormat } from "@ctxpack/core";
import { packDirectory } from "@ctxpack/core/node";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { version: string };

const HELP = `ctxpack packs a codebase into token-budgeted context for a coding agent.

Usage:
  ctxpack [path] --query <task> [options]

Options:
  -q, --query <text>       Task or question the context should answer
  -b, --budget <n>         Token budget, such as 32000 or 32k (default 32k)
  -f, --format <format>    markdown (default), xml, or json
  -o, --out <file>         Write the pack to a file instead of stdout
      --embed <mode>       none (default) or hash
      --cache              Use the .ctxpack cache (default)
      --no-cache           Parse every file again
      --cache-dir <dir>    Cache directory (default <path>/.ctxpack/cache)
      --max-files <n>      Maximum source files to parse
      --quiet              Do not print the summary on stderr
  -h, --help               Show this help
  -v, --version            Print the version

Examples:
  ctxpack . --query "add retry to http client" --budget 32k
  ctxpack ./src --query "where is auth checked" --format json --budget 8k
`;

export async function main(argv: string[]): Promise<number> {
  // pnpm passes the documented `pnpm ctxpack -- <dir>` separator through to the CLI.
  if (argv[0] === "--") argv = argv.slice(1);
  let values: ReturnType<typeof parseArgs>["values"];
  let positionals: string[];
  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        query: { type: "string", short: "q" },
        budget: { type: "string", short: "b", default: "32k" },
        format: { type: "string", short: "f", default: "markdown" },
        out: { type: "string", short: "o" },
        embed: { type: "string", default: "none" },
        cache: { type: "boolean" },
        "no-cache": { type: "boolean", default: false },
        "cache-dir": { type: "string" },
        "max-files": { type: "string" },
        quiet: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid arguments";
    console.error(message);
    console.error("Run ctxpack --help for usage.");
    return 1;
  }

  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }
  if (positionals.length > 1) {
    console.error("Pass a single directory.");
    return 1;
  }
  const query = asString(values.query);
  if (!query) {
    console.error("Missing --query.");
    return 1;
  }

  try {
    const format = parseFormat(asString(values.format) ?? "markdown");
    const embed = asString(values.embed) ?? "none";
    if (embed !== "none" && embed !== "hash") {
      throw new Error("Expected --embed none or --embed hash");
    }
    const maxFilesFlag = asString(values["max-files"]);
    const maxFiles = maxFilesFlag === undefined ? undefined : parsePositive(maxFilesFlag);
    const cacheDir = asString(values["cache-dir"]);
    const out = asString(values.out);
    const output = await packDirectory(positionals[0] ?? ".", {
      query,
      budget: parseBudget(asString(values.budget) ?? "32k"),
      format,
      embed,
      cache: values["no-cache"] !== true && values.cache !== false,
      ...(cacheDir ? { cacheDir } : {}),
      ...(maxFiles !== undefined ? { maxFiles } : {}),
    });
    if (out) await writeFile(out, output.rendered);
    else process.stdout.write(output.rendered);
    if (!values.quiet) {
      const timings = output.result.timings;
      console.error(
        `ctxpack: used ${output.result.used}/${output.result.budget} ${output.result.tokenCounter} tokens · ${output.result.stats.includedFull} full · ${output.result.stats.includedSignature} signatures · ${output.result.files.length} files · ${timings?.totalMs ?? 0}ms`,
      );
    }
    return 0;
  } catch (error) {
    if (isCtxpackError(error)) {
      console.error(error.message);
      return error.code === "INVALID_ARGUMENT" ? 1 : 2;
    }
    console.error(error instanceof Error ? error.message : "ctxpack failed");
    return 2;
  }
}

function asString(
  value: string | boolean | Array<string | boolean> | undefined,
): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function parseFormat(value: string): PackFormat {
  if (value === "md" || value === "markdown") return "markdown";
  if (value === "xml" || value === "json") return value;
  throw new Error("Expected --format markdown, xml, or json");
}

function parsePositive(value: string): number {
  if (!/^\d+$/.test(value)) throw new Error("--max-files must be a positive integer");
  const parsed = Number(value);
  if (parsed < 1) throw new Error("--max-files must be a positive integer");
  return parsed;
}
