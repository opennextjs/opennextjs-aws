import { createMainHandler } from "../core/createMainHandler.js";
import { setNodeEnv } from "./util.js";

// We load every config here so that they are only loaded once
// and during cold starts
setNodeEnv();
setNextjsServerWorkingDirectory();

// Because next is messing with fetch, we have to make sure that we use an untouched version of fetch
globalThis.internalFetch = fetch;

/////////////
// Handler //
/////////////

export const handler = await createMainHandler();

//////////////////////
// Helper functions //
//////////////////////

function setNextjsServerWorkingDirectory() {
  // WORKAROUND: Set `NextServer` working directory (AWS specific)
  // See https://opennext.js.org/aws/v2/advanced/workaround#workaround-set-nextserver-working-directory-aws-specific
  // Runtimes that do not support `process.chdir` (e.g. Cloudflare Workers)
  // delete this block.
  //#override setNextjsServerWorkingDirectory
  process.chdir(__dirname);
  //#endOverride
}
