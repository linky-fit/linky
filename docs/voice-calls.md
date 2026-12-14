# Voice calls and turn.linky.fit

Open Linky in two WebRTC-capable browsers, save each other as contacts and
keep both apps in the foreground. Tap the phone in a direct conversation
and confirm. Only live invitations ring, for up to 30 seconds. The first
answer the caller receives wins. The microphone opens on Call or Answer.
Leaving the foreground ends the call. There is no push, call history or
native phone integration.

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
   no-cli
   no-multicast-peers
   no-tcp-relay
   no-dtls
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
   identity and the time of the request. It receives no call id, peer or SDP.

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
