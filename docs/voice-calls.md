# Voice calls and turn.linky.fit

Save each other as contacts, open a direct conversation and tap the phone.
Only a saved, unblocked contact can ring. The first answering device wins.
The microphone opens on Call or Answer. Invitations expire after 30 seconds.

- **Web** needs both apps in the foreground. Hiding the page ends the call.
- **iOS and Android** use native WebRTC. The system manages audio and
  call controls while Linky is in the background. Use the system route
  picker on iOS or Audio output on Android to select a speaker or headset.
  Allow notifications to receive calls when Linky is closed. Make a first
  call with Linky open to grant microphone permission. Android can require
  unlocking to open the app on Answer. Force-stopping the app can prevent
  delivery. A background invitation that rings until timeout leaves a
  missed-call notification. No call history is written to chat.

The [encrypted signaling channel](../packages/linkstr/docs/app-messages.md#voice-calls)
carries invitations and connection descriptions. Only after acceptance
does each side gather network addresses and send its description. Media
travels over WebRTC. A TURN server can observe addresses, timing and volume
but cannot decrypt the audio.

Choose a mode in Settings → Advanced → Voice call. This choice stays on the device.

- **Automatic** gathers direct and relay candidates together. ICE prefers
  direct paths. Even a direct call can allocate TURN capacity during setup.
  If credentials are unavailable the browser can still try a direct path.
- **Direct only** skips TURN credentials and relay candidates on this
  device. STUN still helps find a public address. The peer controls their
  own mode. Direct connections can reveal your IP address to the peer.
- **Private** allows only TURN candidates on this device. A missing relay
  fails the call. See [WebRTC privacy controls](https://www.rfc-editor.org/rfc/rfc8827.html#section-6.4).

For a custom server enter a TURN URI such as `turns:example.org:5349?transport=tcp`
and a username and password issued by its operator. These replace Linky's
ICE servers until reload. Never enter a server's shared signing secret.
Leaving the URI blank uses Linky's service.

## Local development

Run `bun run dev` from the repository root. Compose starts coturn on
loopback port 3478, UDP and TCP. Bun starts the push credential issuer
on port 8787 with the matching development-only secret. A loopback push URL
selects local STUN and TURN without TLS. The Android emulator reaches coturn
at `10.0.2.2`. Forward the local push, Nostr and Evolu TCP ports with
`adb reverse` for the emulator. Never reuse the local secret in production.

Use two profiles on the same host, select Private in each, and confirm
both selected candidates are relay candidates in WebRTC diagnostics.
Both allocations live inside the same container. This setup publishes no
relay range for external peers. For real phones on other networks use
the public deployment below. A local Release build needs the variables
in `apps/linky/.env.development` exported and `LINKY_NATIVE_SERVICES=local`
during native prebuild.

## Native ringing

Install a new native build. Deploy the [push service](../apps/push/README.md#native-call-wakes)
with Expo push delivery for Android and an APNs signing key for iOS.
Keep the Push Notifications entitlement and audio and VoIP background
modes. Use the matching application id, APNs environment and Firebase
configuration. The default local stack does not contain production push
credentials. The iOS simulator lacks the system call screen and uses
Linky’s in-app controls. Check CallKit on a physical iPhone.

After publishing the invite, the caller posts a pairwise wake key, call id,
expiry and encrypted wrap id to the push service. It can correlate calls
to the same device, network addresses, timing, caller-key digests and
recipient registrations. It does not need the caller's name, address book,
SDP or microphone audio. Each device registers up to 800 eligible contacts
under the service's 64 KiB request limit. Others can still call in the foreground.

On iOS, PushKit reports a generic Linky call to CallKit immediately.
Android receives a high-priority data push and posts a CallStyle notification.
The phone fetches the specific gift wrap, checks the identity, contact and
block list and verifies the invitation before using the caller name or
acting on Answer. A rejected or unavailable invitation closes the prompt.
Signaling, including cancellation, stays on Nostr.

Before release, call a signed physical build on each platform with the app
backgrounded, locked and cold. Check answer, decline, remote hangup, a
second answering device, blocked callers, permission denial, microphone
mute, Bluetooth switching, timeouts and a network change. Check that the
microphone indicator clears after ending a locked call.

## Host the default relay

1. Point `turn.linky.fit` directly to a public IP on a host running a maintained
   [coturn](https://github.com/coturn/coturn/blob/master/docker/coturn/README.md)
   release. The push VPS can share this role. Bypass HTTP proxies and CDNs.
   Publish AAAA only with tested IPv6 connectivity. Keep both servers' clocks
   synchronized. Behind NAT use coturn's `external-ip=PUBLIC/PRIVATE` with
   port-preserving forwarding and test relay-to-relay traffic.
2. Allow inbound **3478/UDP** for STUN and TURN, **3478/TCP** for TURN and
   **5349/TCP** for TURN over TLS. Install a publicly trusted certificate
   for the hostname with its full chain and renew it automatically. Permit
   **49152–65535/UDP** in both directions for relay traffic, including the
   cloud firewall. A smaller range works if coturn and the firewall agree.
   Allow outbound UDP to public peer ports. Linux host networking avoids
   Docker translating thousands of ports.
3. Generate one secret with `openssl rand -hex 32`. Put the same value in
   coturn's protected configuration and the push service's
   `PUSH_TURN_SECRET`. Keep it out of builds, logs, git and command arguments.
   Restart both services after rotation. Start from the
   [coturn configuration reference](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)
   with these settings, replacing the placeholders.

   ```ini
   realm=turn.linky.fit
   listening-port=3478
   tls-listening-port=5349
   min-port=49152
   max-port=65535
   fingerprint
   use-auth-secret
   static-auth-secret=<shared secret>
   cert=<full chain path>
   pkey=<private key path>
   no-multicast-peers
   no-tcp-relay
   ```

4. Deny relaying to loopback, private, link-local, metadata and internal
   networks for both IP families with peer ACLs and egress rules. Keep
   public relay-to-relay traffic working. Set allocation and bandwidth caps
   (`user-quota`, `total-quota`, `bps-capacity`) to the host's budget. Alert
   on allocation failures, saturation, certificate expiry and bandwidth.
   A Nostr key is free to create. The signed challenge and rate limits do
   not establish a paid entitlement. Minimize IP and allocation log retention.
5. Deploy the [push service](../apps/push/README.md) with the app origins
   allowed by CORS and its trusted proxy IPs configured. The app requests
   credentials on each side, even with notifications off. Push learns that
   identity and the time of the request. The credential request itself contains no call id, peer or SDP.

At an assumed 50 kbit/s in each direction including overhead, one relayed
call uses about 100 kbit/s outbound and the same inbound, or **45 MB outbound
per call-hour**. Budget 45 GB outbound per 1,000 relayed hours, plus headroom.
Measure peak concurrent allocations separately because each browser may
gather several candidates.

## Acceptance checks

From two external networks verify a call in Automatic, then Private on
both devices. Check the selected ICE pair in browser WebRTC diagnostics
and confirm increasing inbound audio bytes on both sides. Test UDP,
block client UDP to exercise TCP, then allow only TCP 5349 to verify the
certificate and TLS path. Check calls lasting over an hour and allocation
refresh before rollout. Avoid sharing raw diagnostics containing addresses
or credentials. With the issuer disabled, Private must fail and two peers
on a direct path must still connect in Automatic.
