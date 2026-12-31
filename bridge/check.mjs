// Check the source, not a running trial. Provide the bundled peer package
// only to the disposable plugin copy. No install or existing user profile.
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { stageActivity } from "../integrations/igor/activity/stage.mjs";
import { stageBoard } from "../integrations/igor/board.mjs";
import { binary, node, piCli, root } from "./runtime.mjs";

export function check() {
  const temp = mkdtempSync("/private/tmp/roam-check-");
  const env = {
    HOME: temp, TMPDIR: temp, PATH: dirname(node) + ":/usr/bin:/bin",
    GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", TRIAL_REX_BINARY: binary,
  };
  const run = (cwd, ...args) => execFileSync(node, args, { env, cwd, stdio: "inherit", timeout: 120000 });
  try {
    run(root, "integrations/igor/sync.mjs", "check");
    run(root, "integrations/pstack/pstack.mjs", "check");
    run(root, "--test", "bridge/smoke.test.mjs", "transport/forward.test.mjs",
      "adapters/index.test.mjs", "integrations/pstack/pstack.test.mjs", "integrations/igor/activity/milestone.test.mjs");
    const plugin = join(temp, "rex-workers");
    const source = join(root, "plugins/rex-workers");
    cpSync(source, plugin, { recursive: true, filter: path => !path.startsWith(join(source, "node_modules")) });
    const comms = join(temp, "agent-comms");
    cpSync(join(root, "integrations/igor/staged/agent-comms"), comms, { recursive: true });
    const sidebar = ["feed", "routines", "vault"];
    for (const id of sidebar) cpSync(join(root, "integrations/igor/staged", id), join(temp, id), { recursive: true });
    stageActivity(temp);
    for (const id of sidebar) run(temp, piCli, "plugin", "check", join(temp, id));
    stageBoard(comms, plugin);
    run(temp, piCli, "plugin", "check", comms);
    run(temp, piCli, "plugin", "check", plugin);
    symlinkSync(join(dirname(piCli), "../../.."), join(temp, "node_modules"), "dir");
    run(plugin, "--import", "@earendil-works/pi-roam/v1/testing/register", "--test",
      "--test-timeout=60000", "test/fleet.test.ts");
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
