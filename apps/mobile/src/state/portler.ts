import { createPortlerEnvironmentAtoms } from "@t3tools/client-runtime/state/portler";

import { connectionAtomRuntime } from "../connection/runtime";

export const portlerEnvironment = createPortlerEnvironmentAtoms(connectionAtomRuntime);
