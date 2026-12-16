#!/usr/bin/env node
import { startServer } from "../dist/main.js";

startServer().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
