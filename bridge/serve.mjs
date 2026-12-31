import { RexClient } from "../../rex-stuff/src/rex-client.mjs";
import { Service } from "./service.mjs";
import { binary, endpoint, isPeer, machineConfig } from "./runtime.mjs";

const machine = process.argv[2];
if (!["studio", "local", "second"].includes(machine) && !isPeer(machine)) throw Error("Unknown lab machine");
const config = machineConfig(machine);
const rex = new RexClient(endpoint(config.dir), binary);
const service = new Service({ ...config, rex });
const stop = await service.start();
console.log(machine + " ready. Profiles: " + Object.keys(config.profiles).join(", "));
for (const signal of ["SIGTERM","SIGINT"]) process.once(signal, () => {
  stop();
  process.exit(0);
});
