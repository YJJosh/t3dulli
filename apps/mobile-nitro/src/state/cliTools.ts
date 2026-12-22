import { createCliToolsEnvironmentAtoms } from "@t3tools/client-runtime/state/cli-tools";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const cliToolsEnvironment = createCliToolsEnvironmentAtoms(connectionAtomRuntime);
