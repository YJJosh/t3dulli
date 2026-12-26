import {
  McpServerName,
  type McpServerVariable,
  type ResolvedMcpServer,
} from "@t3tools/contracts/agentTools";
import { type ProfileMcpServer, type ProfileMcpValue } from "@t3tools/contracts/profiles";
import { type SecretReference } from "@t3tools/contracts/secretReference";
import { isSecretReference } from "@t3tools/contracts/settingsSecretValue";
import type * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Drivers whose sessions read the thread's MCP servers; Muse and Pi do not; OpenCode has no profiles. */
export const PROFILE_MCP_DRIVERS: ReadonlySet<string> = new Set([
  "claudeAgent",
  "codex",
  "acpRegistry",
  "antigravity",
  "cursor",
  "kiro",
  "fx",
]);

const isMcpServerName = Schema.is(McpServerName);

/**
 * The servers a session opens with, secrets read. Fails with a message for the user rather than
 * starting a server without its credentials or running a command this machine has not allowed.
 */
export const resolveProfileMcpServers = Effect.fn("Profiles.resolveMcpServers")(function* (input: {
  readonly servers: Readonly<Record<string, ProfileMcpServer>>;
  readonly allowCommands: boolean;
  readonly resolver: Option.Option<SecretResolver.SecretResolver["Service"]>;
}) {
  const entries = Object.entries(input.servers);
  const badName = entries.find(([name]) => !isMcpServerName(name))?.[0];
  if (badName !== undefined)
    return yield* Effect.fail(
      `MCP server "${badName}" needs a new name in Settings → Profiles: lowercase letters, digits, - and _, starting with a letter, at most 48 characters.`,
    );
  const commands = entries.flatMap(([name, server]) => ("command" in server ? [name] : []));
  if (commands.length > 0 && !input.allowCommands)
    return yield* Effect.fail(
      `This profile runs MCP commands (${commands.join(", ")}). Turn on Allow MCP commands in Settings → Profiles on this machine, or remove them from the profile.`,
    );
  const references: SecretReference[] = [];
  const owners: string[] = [];
  for (const [name, server] of entries)
    for (const value of Object.values(
      "command" in server ? (server.env ?? {}) : (server.headers ?? {}),
    ))
      if (isSecretReference(value)) {
        references.push(value);
        owners.push(name);
      }
  const values =
    references.length === 0
      ? []
      : Option.isSome(input.resolver)
        ? yield* input.resolver.value.read(references)
        : references.map(() => undefined);
  const secrets = new Map<SecretReference, string>();
  for (const [index, reference] of references.entries()) {
    const value = values[index];
    if (value === undefined || value.trim() === "") {
      const provider = Option.isSome(input.resolver)
        ? yield* input.resolver.value.label(reference.provider)
        : reference.provider;
      return yield* Effect.fail(
        `MCP server ${owners[index]} could not read its credential from the secret provider "${provider}". Unlock it, then select Refresh in Settings → Providers and try again.`,
      );
    }
    secrets.set(reference, value);
  }
  const variables = (
    values: Readonly<Record<string, ProfileMcpValue>> | undefined,
  ): McpServerVariable[] =>
    Object.entries(values ?? {}).map(([name, value]) =>
      isSecretReference(value)
        ? { name, value: secrets.get(value)!, sensitive: true }
        : { name, value, sensitive: false },
    );
  return entries.map(([name, server]): ResolvedMcpServer => ({
    name,
    transport:
      "command" in server
        ? {
            type: "stdio",
            command: server.command,
            args: server.args ?? [],
            env: variables(server.env),
          }
        : { type: "http", url: server.url, headers: variables(server.headers) },
  }));
});
