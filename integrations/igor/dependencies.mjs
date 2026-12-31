import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Project only required packages (and non-optional peers) from upstream's
// text lock, preserving nested overrides such as psychoscript/acorn.
export function dependencies(checkout, id, location) {
  const pkg = JSON.parse(readFileSync(join(checkout, 'roam/plugins', id, 'package.json')));
  const dependencies = id === 'cards'
    ? Object.fromEntries(['@openuidev/intelligent-ui-library', '@openuidev/lang-core', '@openuidev/react-lang', 'react', 'react-dom', 'zod'].map(name => [name, pkg.devDependencies[name]]))
    : pkg.dependencies;
  const source = JSON.parse(readFileSync(join(checkout, 'bun.lock'), 'utf8').replace(/,(\s*[}\]])/g, '$1'));
  const packages = {};
  function visit(name, parents = []) {
    const key = [...parents.map(parent => parent + '/' + name), name].find(key => Object.hasOwn(source.packages, key));
    if (!key) throw Error('Missing locked ' + name);
    if (Object.hasOwn(packages, key)) return;
    const entry = source.packages[key];
    const [spec, registry, meta, integrity] = entry;
    if (registry || !/^(@[\w.-]+\/)?[\w.-]+$/.test(name) || !spec.startsWith(name + '@') ||
        !/^\d+\.\d+\.\d+([+-][\w.-]+)?$/.test(spec.slice(name.length + 1)) ||
        !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw Error('Unexpected lock entry ' + key);
    packages[key] = entry;
    for (const dep of Object.keys(meta.dependencies ?? {})) visit(dep, [key, ...parents]);
    for (const dep of Object.keys(meta.peerDependencies ?? {})) {
      if (!meta.optionalPeers?.includes(dep)) visit(dep, [key, ...parents]);
    }
  }
  for (const [name, version] of Object.entries(dependencies)) {
    visit(name);
    if (packages[name][0] !== name + '@' + version) throw Error('Version mismatch ' + name);
  }
  const workspace = { name: id + '-deps', dependencies };
  const lock = { lockfileVersion: 1, configVersion: 1, workspaces: { '': workspace }, packages };
  mkdirSync(location);
  writeFileSync(join(location, 'package.json'), JSON.stringify(workspace));
  writeFileSync(join(location, 'bun.lock'), JSON.stringify(lock));
}
