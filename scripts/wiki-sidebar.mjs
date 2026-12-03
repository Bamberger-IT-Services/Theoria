#!/usr/bin/env node
// Erzeugt _Sidebar.md für das Forgejo-Wiki aus den Kopfdaten der Anleitungen.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const dir = process.argv[2] || "wiki";
const files = (await readdir(dir)).filter((f) => /^\d\d-.+\.md$/.test(f)).sort();
const lines = ["**[Start](Home)**", ""];
for (const f of files) {
  const text = await readFile(path.join(dir, f), "utf8");
  const titel = (text.match(/^titel:\s*(.+)$/m) || [])[1] || f;
  lines.push("- [" + titel.trim() + "](" + f.replace(/\.md$/, "") + ")");
}
process.stdout.write(lines.join("\n") + "\n");
