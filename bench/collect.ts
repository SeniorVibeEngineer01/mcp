import { resolve } from "node:path";
import { collect } from "./blind.js";
const [id, task = "courier", rounds = "2", server = "dist/src/server.js", agents = "AGENTS.md"] =
  process.argv.slice(2);
await collect(id, task, Number(rounds), resolve(server), resolve(agents));
