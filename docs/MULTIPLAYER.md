# Multiplayer

Drive → **Multiplayer** lists open matches and lets anyone on the team host one. Up to six players take blue or red stations, each with their own REEFSCAPE robot. Empty stations are fine.

## How it runs

- **The host's browser runs the match.** Its physics worker simulates every robot. Other players send their controls and receive about 30 compact updates a second (under 2.5 KB each).
- **Players connect directly to the host** over WebRTC data channels. The API only lists hosts and passes one connection offer and answer per player; match traffic never reaches AWS.
- **Your own robot is predicted locally** (`simulation/predictor.ts`) with the same drivetrain code, then eased toward the host's position, so it responds at once.
- **Players trust the host.** There is no cheat protection, by design.
- If a player leaves, their robot stops and the match continues. If the host leaves, the match ends.
- Everyone plays the standard season field. A robot's own field edits are ignored.

Points go to the alliance that owns the goal. Autonomous, climbing, fouls, ranking points and the processor's hand-back to the other alliance are not modelled.

## Cost

Match hosting adds four routes to the existing robots Lambda and short-lived rows in the existing table. A host checks in every 2 seconds while waiting and every 5 during a match, which is well under one US cent an hour. There is no new fixed cost.

Browsers use Cloudflare's free public STUN server to learn their own network address. It sees that address and nothing about the match.

## Networks that block direct connections

Some managed Wi-Fi stops devices from reaching each other. Joining then fails with “Could not connect directly to the other player.” A relay on a server that every player can reach fixes this. [coturn](https://github.com/coturn/coturn) is free:

```
# /etc/turnserver.conf
listening-port=3478
listening-ip=<server LAN address>
relay-ip=<server LAN address>
min-port=49160
max-port=49260
realm=polysim
lt-cred-mech
user=polysim:polysim
no-tls
no-dtls
no-tcp-relay
no-multicast-peers
```

1. Allow UDP and TCP 3478 and UDP 49160–49260 from the player network to the server.
2. Set `relayUrl: 'turn:<server LAN address>:3478'` in `cdk/lib/config.ts` and deploy.

Direct connections are still tried first. The sign-in is public in this repository, so **keep the relay reachable only from the school network**, never from the internet.

## Try it on one computer

```
npm run build
npm run multiplayer:local
```

Open http://localhost:4174 in several windows. This uses the real app and API with an in-memory store and a stand-in player, so it needs no sign-in and never contacts AWS.
