// Apply only to private copies of the verified Igor stage. Never patch the cache.
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";

export function stageActivity(plugins) {
  execFileSync("/usr/bin/patch", ["-f", "-F", "0", "-p1", "-i", join(import.meta.dirname, "roam.patch")],
    { cwd: plugins, stdio: ["ignore", "pipe", "inherit"] });
  for (const name of ["activity.ts", "activity-server.ts", "activity-worker.ts", "milestone.ts"])
    copyFileSync(join(import.meta.dirname, name), join(plugins, "feed", name));
}
