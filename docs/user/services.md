# Dev services with Portler

[Portler](https://github.com/YJJosh/Portler) starts a project's dev servers and databases on free ports, so several checkouts of one project can run at once. T3 Dulli shows what Portler runs on each connected machine and lets you start, open, and share it.

A project needs a `portler.yml` in its folder. Ask an agent to write one, or run `portler init` there.

## Start and open services

- **In a thread**: open the right panel and choose **Services** (on mobile: the thread's **Terminal** menu → **Services**). It covers the thread's own checkout.
- **Everything at once**: the **Services** page in the sidebar lists every project Portler runs on every connected machine (on mobile: **Settings → Services**).

Click a running service to open it. On the web and desktop it opens in the [built-in browser](./browser.md); on mobile it opens in the phone's browser. Portler doesn't record what a service speaks, so a database is clickable too but has no page to show.

An address like `http://localhost:4100` only works on the machine that runs the service. To open it from another device, share the project first.

## Share on Tailscale

Choose **Share on Tailscale** in the project's menu. Its services get an address that every device in your tailnet can open, and nobody outside it. **Show QR code** opens a service on a phone.

Turning sharing on or off restarts the running services, because they need to learn their new address. The machine must be signed in to [Tailscale](./remote-access.md).

Agents can do the same with the `portler` command, so "start this project and give me a Tailscale link" works in any thread.

## Start services with every new worktree

Add `portler up -d` to the project's [setup action](./t3-json.md), for example `npm install && portler up -d`. Each new worktree or workspace then starts with its own running services.

Deleting a worktree or workspace stops its services first.

## Install and update Portler and Workler

T3 Dulli uses the `portler` and `workler` commands installed on each machine, so they update without a new T3 Dulli release. See [Update Workler and Portler](./updating.md#update-workler-and-portler).
