// Pi internals that have no RPC command (SettingsManager, PackageManager...)
// are imported from the Pi package this very process runs from, so the
// classes are the same instances Pi uses. Aurora passed the directory in an
// env var; here it is found from Pi's own entry script.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PI_PACKAGE = '@earendil-works/pi-coding-agent';
let packageDir: string | undefined;

function findPackageDir(): string {
  if (process.env.VESPER_PI_PACKAGE_DIR) return process.env.VESPER_PI_PACKAGE_DIR;
  let dir = dirname(realpathSync(process.argv[1] || '.'));
  while (dir !== dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === PI_PACKAGE) return dir;
    dir = dirname(dir);
  }
  throw new Error('control.pi_package_not_found');
}

/** `importPi('dist/core/settings-manager.js')` */
export async function importPi(path: string): Promise<any> {
  packageDir ??= findPackageDir();
  return import(pathToFileURL(join(packageDir, path)).href);
}
