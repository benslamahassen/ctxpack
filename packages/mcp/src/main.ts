import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { isCtxpackError, parseBudget, type PackFormat } from "@ctxpack/core";
import { packDirectory } from "@ctxpack/core/node";
import { z } from "zod";

const server = new McpServer({
  name: "ctxpack",
  version: "0.1.0",
});

server.registerTool(
  "pack_context",
  {
    title: "Pack context",
    description:
      "Pack a local codebase into a token budget for a coding task. Returns Markdown, XML, or JSON with full bodies for the most relevant symbols and signatures for the rest.",
    inputSchema: {
      path: z
        .string()
        .min(1)
        .describe("Directory to pack. Defaults to the workspace root when you pass '.'."),
      query: z.string().min(1).describe("Task or question the packed context should answer."),
      budget: z
        .union([z.number().int().positive(), z.string().min(1)])
        .optional()
        .describe("Token budget, such as 32000 or 32k. Default 32000."),
      format: z
        .enum(["markdown", "xml", "json"])
        .optional()
        .describe("Output format. Default markdown."),
      embed: z
        .enum(["none", "hash"])
        .optional()
        .describe("Optional local hashing embedder. Default none."),
    },
  },
  async (args) => {
    try {
      const format: PackFormat = args.format ?? "markdown";
      const output = await packDirectory(args.path, {
        query: args.query,
        budget: parseBudget(args.budget ?? 32_000),
        format,
        embed: args.embed ?? "none",
      });
      const summary = `used ${output.result.used}/${output.result.budget} ${output.result.tokenCounter} tokens; ${output.result.stats.includedFull} full; ${output.result.stats.includedSignature} signatures; ${output.result.files.length} files`;
      return {
        content: [
          { type: "text", text: output.rendered },
          { type: "text", text: summary },
        ],
      };
    } catch (error) {
      const message =
        isCtxpackError(error) || error instanceof Error ? error.message : "pack_context failed";
      return {
        isError: true,
        content: [{ type: "text", text: message }],
      };
    }
  },
);

export async function startServer(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
