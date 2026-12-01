# Guest links

Share a single thread with a teammate in their browser—no account required. Guests see messages and agent activity stream live, and any message they send waits for your approval before running.

## Prerequisites and sharing

- Enable **Settings → Labs → Guest links** on the host machine (turning it off pauses all active guest links on that machine).
- Link the host to [T3 Connect](./remote-access.md) and keep it online while the guest uses the link.

In T3 Dulli, link the host from a terminal on it (the app's T3 Connect sign-in does not work with the public T3 Connect):

```sh
t3 connect link              # over SSH it signs in with a code you approve on any device
t3 connect status            # shows whether the tunnel is up
```

- On a Mac or PC with the desktop app, use the `t3` command the app installs, then restart the app. On a server, run `t3 service restart` (or start it with `t3 serve`).
- The T3 Connect address serves only guest links—not the app, pairing, sign-in, or webhooks—so your own devices keep reaching the machine over your network or tailnet.
- To turn it off, run `t3 connect unlink` (or `t3 connect logout`, which also forgets the sign-in) and restart.

1. Open the thread's menu (or command palette / mobile long-press) and choose **Share with guest**.
2. Send the copied link to one person (works in one browser and expires after 24 hours).
3. Guest messages appear at the end of the thread (**Request** in the sidebar). Choose **Send** to run as a normal turn (in the thread's current permission mode—review text and files first) or **Dismiss**.

Choose **Stop sharing** anytime to revoke immediately. Archiving the thread, generating a new link, or unlinking T3 Connect also ends the link.

## What guests can see and attach

- **Visible**: Thread messages, files, agent replies, images, reasoning, plans, questions, and command output. Anything the agent printed is visible—only share threads you're comfortable exposing. Guests don't get the thread's profile, branch, or folder, though the agent's own work can mention them.
- **Restricted**: No diffs, file browser, model switching, forking, reverting, or answering approvals/questions.
- **Attachments**: Up to 4 files (10 MB total) per message (PNG, JPEG, GIF, WebP images + other files), up to 20 MB total across pending unapproved messages. Dismissing or ending the link deletes pending files.
