# Mobile notifications

Get push alerts, Live Activities, and home-screen widgets on iOS and Android when agents finish, fail, or need your approval or input.

## T3 Dulli on Android

Pair your own server, then enable **Settings → Notifications → Background phone notifications**.
This is off by default. Allow Android notification permission and, when offered, exempt Dulli
from battery optimization for more timely delivery with the screen off. Your phone must remain
connected to your tailnet and your server must be running. No Google Play services, Firebase,
T3 Connect, or third-party push server is needed.

Dulli keeps a background connection and shows a low-priority **Dulli connected** notification
with connection status. If it says **Re-pair**, pair that server again in Dulli; that server stays
paused until its pairing changes or you toggle the switch. **Update** means the installed app and
that server run different versions; Dulli checks again every 15 minutes. Network changes reconnect
immediately.
It alerts for pending approvals and questions and finished turns. Child agents can request input, but their
completed work is reported through the parent rather than posting another finished-turn alert. Tap an alert to open its thread. Alerts for the thread currently
visible in Dulli are suppressed; answering a request on another device clears its alert when
the server connection is available again. Reconnecting does not repeat delivered alerts. Only the
latest finished-turn notification per thread is kept, with at most 20 finished notifications total;
older finished notifications are removed to leave room for questions and approvals.

Turn the switch off to stop the service and remove its notifications. Android may still delay
or stop delivery in Doze or under manufacturer battery restrictions, even with the exemption.
Swiping away the app normally leaves the service running; force-stopping it in Android Settings
stops delivery until you reopen it. When enabled, it restarts after boot and unlock. While offline,
only the latest finished turn per thread can be recovered from the server's current state.

## T3 Connect push notifications

The rest of this page covers push through T3 Connect, which T3 Dulli does not use (see [guest links](./guest-links.md)).

## Prerequisites

- Sign in to **T3 Connect** on both your phone and host machine (direct/Tailscale connections alone do not deliver background push notifications).
- Enable **Publish agent activity** in **Settings → Sharing & access** on the host.
- Enable **Device Notifications** in **Settings → Notifications** on mobile (Android requires Android 7.0+ and Google Play services).

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open T3; marks unfinished work stale after 10 minutes).

## Notes

- Ordinary alerts are muted while the mobile app is in the foreground, though viewing a thread on another device does not silence your phone.
- Force-stopping T3 Code in Android system Settings pauses push delivery until you reopen the app.
