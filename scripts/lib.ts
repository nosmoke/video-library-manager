import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** True when the module was started from the command line, not imported. */
export function isMain(moduleUrl: string): boolean {
  return (
    process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(moduleUrl)
  );
}
