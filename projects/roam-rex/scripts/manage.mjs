// Build private per-Mac copies; no installation, live inference or Pi settings changes.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";

const root = dirname(import.meta.dirname);
const node = process.execPath;
const cli = join(dirname(node), "../../pi-roam/node_modules/@earendil-works/pi-roam/dist/pi-roam.js");
const binary = join(homedir(),
  "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex");
const id = "rex-workers";
const [action, ...args] = process.argv.slice(2);
if (!["check", "stage"].includes(action) || args.length > 1 || (args.length && args[0] !== id)) {
  console.error("Usage: ./manage check|stage [rex-workers]");
  process.exitCode = 1;
} else {
  process.umask(0o077);
  const temp = mkdtempSync("/private/tmp/roam-plugins-");
  const scratch = mkdtempSync(join(temp, "build-"));
  const env = {
    HOME: scratch, TMPDIR: scratch, PATH: dirname(node) + ":/usr/bin:/bin",
    GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", TEST_REX_BINARY: binary,
  };
  const run = (...args) => execFileSync(node, args, { env, cwd: root, stdio: "inherit", timeout: 120000 });
  let keep = false;
  try {
    const src = join(root, "plugins", id);
    const dest = join(temp, id);
    if (JSON.parse(readFileSync(join(src, "plugin.json"), "utf8")).name !== id) throw Error("Unexpected plugin: " + id);
    cpSync(src, dest, { recursive: true, filter: path =>
      path !== join(src, "node_modules") && path !== join(src, "test") });
    // Do not install test commands whose source only exists in the checkout.
    const pkg = join(dest, "package.json");
    const { scripts, ...runtime } = JSON.parse(readFileSync(pkg, "utf8"));
    writeFileSync(pkg, JSON.stringify(runtime, null, 2) + "\n");
    if (action === "stage") {
      const { desktop } = await import("./desktop.mjs");
      await desktop(temp, root, binary);
      const icon = "/Applications/Rex.app/Contents/Resources/App Icon.icns";
      if (existsSync(icon)) {
        const png = join(scratch, "icon.png");
        execFileSync("/usr/bin/sips", ["-s", "format", "png", "-z", "64", "64", icon, "--out", png],
          { env, timeout: 5000, stdio: "ignore" });
        writeFileSync(join(dest, "rex-icon.ts"),
          'export const rexIcon = "data:image/png;base64,' + readFileSync(png).toString("base64") + '";\n');
      }
    }
    run(cli, "plugin", "check", dest);
    if (action === "stage") {
      rmSync(scratch, { recursive: true });
      keep = true;
      console.log(temp);
    } else {
      run("--test", "test/rexherd.test.mjs");
      if (!args.length) {
        run("integrations/pstack/pstack.mjs", "check");
        run("--test", "integrations/pstack/pstack.test.mjs");
      }
    }
  } finally { if (!keep) rmSync(temp, { recursive: true, force: true }); }
}
