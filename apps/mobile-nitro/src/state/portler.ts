import { createPortlerEnvironmentAtoms } from "@t3tools/client-runtime/state/portler";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const portlerEnvironment = createPortlerEnvironmentAtoms(connectionAtomRuntime);
