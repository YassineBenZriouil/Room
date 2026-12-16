# TURN: does Room need it?

Room connects browsers directly. Some networks (many offices, some mobile networks) block that. A TURN server passes the sound on when a direct connection is not possible. Nothing is set up today: this page is for deciding.

## What happens without it
Trystero's docs estimate that 10 to 15% of connections cannot be made directly. Room then says who cannot hear whom, keeps trying, and suggests another network. Our own tests ran on one computer, so they say nothing about how often this happens to real people. **Suggestion: try Room with friends on their real networks first, and add TURN only if the message appears.**

## What it would cost
Prices were read on 16 December 2026.

| Option | Price | For | Against |
|---|---|---|---|
| **Cloudflare Realtime TURN** | First 1,000 GB free, then $0.05 per GB sent to users ([FAQ](https://developers.cloudflare.com/realtime/turn/faq/)) | Free for a small app. Also on ports 80 and 443, which strict networks allow. | Needs a Cloudflare account and a small function for passwords. |
| **Metered** | Trial with 500 MB. Then $99 a month for 150 GB, extra $0.40 per GB ([prices](https://www.metered.ca/stun-turn)) | Simple to set up, with support. | Expensive for a hobby app. |
| **Twilio** | $0.40 per GB in the US and Germany, $0.60 to $0.80 elsewhere ([prices](https://www.twilio.com/en-us/stun-turn/pricing)) | Pay only for use. | 8 times Cloudflare's price, and nothing free is listed. |
| **Own server with coturn** | A small server. For example Hetzner CX23: €5.99 a month without VAT, 20 TB included, but not available to order on that day ([prices](https://www.hetzner.com/cloud/cost-optimized)) | Full control, and no other company sees the traffic. Fits a server you already have. | You keep it updated and safe. One location, so slower for people far away. |

**How much data is that?** An estimate, not a measurement: one direction of speech is about 40 kbit/s with overhead, so about 18 MB an hour. Two people who both need TURN use about 36 MB an hour. The free 1,000 GB would last for more than 25,000 such hours a month. Only connections that cannot be direct use TURN.

TURN does not let the server listen: the sound stays encrypted between the browsers. The server does see IP addresses, and when and how much people talk.

## The passwords
A TURN server needs a username and a password. Everything in Room's build can be read by anyone who opens the app, **so a permanent password there is public**, and strangers can use it at your cost.

The safe way is a small function (for example on Vercel) that keeps the secret and hands out passwords that work for a few hours. Cloudflare has [one request for this](https://developers.cloudflare.com/realtime/turn/generate-credentials/), and coturn supports it too. This would be Room's only server part.

## What is ready in the code
`VITE_TURN_CONFIG` is read when the app is built. It is empty by default, and Room then works as today. It takes a JSON list:

```
VITE_TURN_CONFIG='[{"urls":"turn:turn.example.com:3478","username":"...","credential":"..."}]'
```

This is enough for a private test, with a password that you remove afterwards. For real use, Room also needs the function above and a few lines that ask it for a password before joining. That is not built.

The privacy page (`src/components/PrivacyScreen.tsx`) says that nothing but relays and STUN helps browsers to connect. Add the TURN server there when it is switched on.

## To decide
1. Wait for real tests, or add TURN now?
2. If now: Cloudflare is the cheapest and the least work. An own server is the choice if no other company should be involved.
