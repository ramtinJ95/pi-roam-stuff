import { join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

// Called with a throwaway HOME and no network. Builds scripts; never evaluates them.
const [dir, roam, ...ids] = process.argv.slice(2);
const json = path => JSON.parse(readFileSync(path));
assert.equal(json(join(roam, 'package.json')).version, '1.12.0');
const builtins = new Set(readdirSync(join(roam, 'plugins'), {withFileTypes:true})
  .filter(e => e.isDirectory())
  .map(e => json(join(roam, 'plugins', e.name, 'plugin.json')).name));
const chord = join(roam, '../chord/dist');
const { buildFacet, discoverPlugins, HostExports } = await import(join(chord, 'node/plugins/index.js'));
const hostExports = new HostExports({dir: roam, conditions: []});
const { BACKGROUND_CONTEXT: context } = await import(join(chord, 'context/index.js'));
// Roam 1.12.0 dist/main.js: KINDS2 and PLUGIN_API_FILES.
const kinds = ['server','worker','web'];
const api = {
  name: '@earendil-works/pi-roam',
  versions: ['v1'],
  files: {
    dir: roam,
    modules: [...kinds, 'web/kit', 'testing', 'testing/component', 'testing/register'],
    conditions: ['source']
  }
};
const web = ['@earendil-works/pi-roam/v1/web/kit','react','react/jsx-runtime','react-dom','react-dom/client',
  '@earendil-works/elanor-react','marked','@earendil-works/elanor-markdown/core','@earendil-works/elanor-markdown/react',
  ...['accordion','autocomplete','button','collapsible','context-menu','popover','tooltip'].map(name=>'@base-ui/react/'+name)];
const {plugins, problems} = await discoverPlugins([dir], { kinds }, context);
if (problems.length) throw Error(JSON.stringify(problems));
assert.deepEqual(plugins.map(p => p.name).sort(), ids.sort());
assert(WebAssembly.validate(readFileSync(join(dir, 'vault/oxide/oxide.wasm'))));
const names = new Set();
for (const plugin of plugins) {
  const manifest = json(join(plugin.dir, 'plugin.json'));
  assert(manifest.name.startsWith('howaboua.') && !names.has(manifest.name));
  names.add(manifest.name);
  for (const name of manifest.requires) assert(builtins.has(name), 'Missing builtin: ' + name);
  assert.deepEqual(Object.keys(plugin.facets).sort(), [...kinds].sort());

  // This files-only subcommand accepts --json, not --dir.
  const findings = JSON.parse(execFileSync(process.execPath, [
    join(roam, 'dist/pi-roam.js'), 'plugin', 'check', plugin.dir, '--json'
  ], {timeout: 20000, encoding: 'utf8'}));
  for (const finding of findings) console.warn(plugin.name, finding.level, finding.path, finding.text);
  for (const kind of Object.keys(plugin.facets)) {
    const v1 = api.name + '/v1';
    const result = await buildFacet(plugin, kind, {
      api, hostExports, platform: kind === 'web' ? 'browser' : 'node',
      hostPackages: [v1, v1 + '/' + kind, ...(kind === 'web' ? web : [])]
    }, context);
    if (result.kind === 'failed') throw Error(plugin.name + '/' + kind + ': ' + result.errors.join('; '));
  }
  console.log(manifest.name, 'OK: plugin check + server, worker, web');
}
