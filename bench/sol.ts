import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export const model = "gpt-6.2-sol",
  effort = "medium";
export async function execute(
  prompt: string,
  options: { server?: string; artwork?: string; cwd?: string; images?: string[] },
) {
  const { cwd, server, artwork, images } = options;
  if (server && !artwork) throw Error("Missing artwork folder");
  const toml =
    "{command=" +
    JSON.stringify(process.execPath) +
    ",args=" +
    JSON.stringify([server, artwork, "--trace"]) +
    ',required=true,default_tools_approval_mode="approve",startup_timeout_sec=30,tool_timeout_sec=90}';
  const args = [
    "exec",
    "--model",
    model,
    "-c",
    "model_reasoning_effort=" + effort,
    "--ignore-user-config",
    ...(server ? ["-c", "mcp_servers.pixelart=" + toml] : []),
    "--sandbox",
    "read-only",
    "--no-subagents",
    "--ephemeral",
    "--json",
    ...(cwd ? ["--skip-git-repo-check", "--cd", cwd] : []),
    ...(images ?? []).flatMap((f) => ["--image", f]),
    "-",
  ];
  const toolNames: string[] = [];
  const proc = spawn("codex", args, { cwd, windowsHide: true, stdio: "pipe", timeout: 900_000 });
  const done = new Promise<number | null>((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", resolve);
  });
  const toolErrors: { tool: string; message: string }[] = [];
  let diagnostics = "",
    answer = "",
    errors: string[] = [],
    tools = 0,
    unexpected = new Set<string>();
  let usage: Record<string, number> | undefined;
  proc.stderr.on("data", (b) => {
    diagnostics = (diagnostics + b.toString()).slice(-3000);
  });
  proc.stdin.on("error", () => {});
  proc.stdin.end(prompt);
  for await (const line of createInterface({ input: proc.stdout })) {
    const ev = JSON.parse(line);
    if (ev.type === "turn.completed") usage = ev.usage;
    if (ev.type === "error" || ev.type === "turn.failed") errors.push(ev.message ?? ev.error?.message);
    if (ev.type === "item.completed") {
      const item = ev.item;
      if (item.type === "agent_message") answer = item.text;
      if (item.type === "mcp_tool_call" && (!server || item.server !== "pixelart"))
        unexpected.add(item.server);
      if (item.type === "mcp_tool_call" && item.server === "pixelart") {
        toolNames.push(item.tool);
        tools++;
        const message = item.error?.message ?? item.result?.content?.[0]?.text ?? "";
        if (item.status === "failed" || item.result?.isError || message.startsWith("Input validation error"))
          toolErrors.push({ tool: item.tool, message: message.slice(0, 320) });
      }
      if (["file_change", "web_search", "command_execution", "collab_tool_call"].includes(item.type))
        unexpected.add(item.type);
      // The CLI emits "exec" for its JS dispatcher in addition to the MCP events it wraps.
      if (item.type === "tool_call" && item.tool !== "exec") unexpected.add(item.tool);
    }
  }
  const code = await done;
  if (code !== 0 || !usage || unexpected.size)
    throw Error(
      "Codex exit " +
        code +
        " unexpected tool=" +
        [...unexpected].join(",") +
        " " +
        errors.join(" ") +
        " " +
        diagnostics,
    );
  return { usage, answer, cliToolEvents: tools, toolErrors, toolNames };
}
