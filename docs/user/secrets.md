# Secrets

Keep credentials in 1Password instead of storing raw values in T3 Code, and let agents request one-off secrets in a private card instead of chat history.

> Note: The 1Password source pickers in credential fields are in preview and may not appear in every build. In-thread secret request cards from agents work everywhere.

## Connect 1Password

Install and sign in to the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the **T3 Code server machine**. On headless or remote servers, use a [1Password service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) so `op` doesn't wait for desktop approval.

1. Open **Settings → Secrets → Add provider** (configured per environment).
2. Enter a name and the 1Password account shorthand, sign-in address (without `https://`), or ID from `op account list`.

## Use secret references

Credential fields in Settings (provider env vars, source control tokens, usage keys, device host tokens) include a source picker: choose **Value** for a literal value or select your 1Password provider and paste a reference like `op://vault/item/field`.

- Click the check button to verify a reference immediately.
- T3 Code reads secrets on demand (e.g. when starting a provider). If 1Password is locked, unlock it on the server and click **Refresh** in **Settings → Providers**.
- Removing a secret provider clears fields referencing it in T3 Code without touching 1Password.

## When an agent asks for a secret

When an agent calls `request_secret`, T3 Code displays a private card in the thread (web, desktop, and mobile) instead of asking you to paste into chat.

- Enter a value (or pick a 1Password reference if configured and permitted) and click **Save securely**, or **Decline**.
- Values never appear in conversation history. For T3 tools, the secret is passed directly without exposing it to the agent; for shell commands, the card tells you that the value is written to a private temporary file readable by the agent's commands for ~24 hours.

## Share a vault with agents

1. Open **Settings → Secrets → Agent vaults → Add agent vault** and enter the exact vault name.
2. Paste its service-account token into the private token field. Install `op` on that **environment's server**.

- Use a separate read-only service account restricted to each vault, and don't keep service-account tokens inside a shared vault.
- Tokens stay in the server's secret storage, not in `settings.json`, synced settings, or chat. **Change token** replaces a credential; **Remove vault** stops new access and deletes its stored token. Revoke unused tokens in 1Password too. Commands already running keep the values they were given.
- Access is either allowed or not—there are no per-use approval prompts. Agents use `secret_list` to find item and field references (no values), then `secret_run` to run a command in the thread's working directory with references mapped to environment variables. `ssh_keys` loads unencrypted OpenSSH private-key references into a private, temporary SSH agent on macOS or Linux for git over SSH.
- Commands need the thread's full-access mode, time out after 120 seconds by default (up to 30 minutes), and return bounded output with exact values masked, including values split across output chunks.
- Masking does **not** catch transformed values (base64, URL encoding, separate characters). These tools prevent accidental disclosure, not malicious access by a process running as your user. Share only small vaults whose credentials you trust agents to use.
- Web and desktop manage vaults on local or remote environments. Mobile can use threads with these tools but has no Secrets settings page yet. Agent vaults are separate from the secret providers used by credential fields above.
