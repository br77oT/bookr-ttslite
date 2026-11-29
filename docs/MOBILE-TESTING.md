# Testing on the phone — common setup issues

Reader (`pojo`) serves **4005**, TTS server (`TTSServer`) serves **4006**. On the phone you browse
to `http://<laptop-LAN-IP>:4005`. It's plain HTTP over the LAN — there is no HTTPS anywhere in
this stack, so "maybe it's https?" is never the answer.

Laptop `192.168.0.5` (`wlp3s0`) · phone `192.168.0.2` (Galaxy S9+, `SM-G965U1`). Both DHCP, both
can move — re-check before assuming.

## The one signal that matters: timeout vs. refused

When a connection to a laptop port fails, *how* it fails tells you which layer is broken:

| symptom | meaning |
|---|---|
| **timeout** / hangs | packets silently dropped → **firewall** |
| **connection refused** | reached the host, nothing listening → **server not running** |
| connects, wrong content | server up, app-level bug |

Don't skip this. Guessing at WiFi/HTTPS/CORS while the answer is one `nc` away wastes a lot of time.

## Diagnostic ladder

Work top to bottom; each step is cheap and eliminates a whole layer.

**1. Are both servers actually up?**

```bash
ss -ltnp | grep -E ':4005|:4006'
```

Expect two lines. The reader can get started on its own by the AutomateLinux `run-nodejs.js`
launcher while **4006 is left down** — page loads on the phone, audio silently fails. That is a
different bug from a firewall block and looks identical from the phone.

Start the missing half. Note `./run.sh` does `fuser -k 4005/tcp` first, so it will kill a reader
another launcher owns; if only 4006 is missing, start it alone:

```bash
cd TTSServer && node server.js
```

**2. Do they answer on the LAN IP (not just localhost)?**

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://192.168.0.5:4005/   # 302
curl -s -o /dev/null -w '%{http_code}\n' http://192.168.0.5:4006/   # 200
```

A server bound to `127.0.0.1` answers localhost but is invisible to the phone.

**3. Is the phone even on the same network?**

```bash
adb connect 192.168.0.2:5555
adb -s 192.168.0.2:5555 shell ip -4 addr show wlan0 | grep inet
```

Both should be `192.168.0.x/24`. If adb itself won't connect, see the wireless-adb notes below.

**4. Test from the phone — this is the step that actually diagnoses it.**

The phone has `toybox nc`; its `curl` reports `000` for everything and is useless here.

```bash
D=192.168.0.2:5555
adb -s $D shell "echo -e 'GET / HTTP/1.0\r\n\r' | toybox nc -w 5 192.168.0.5 4005 | head -3"
```

Always run a **control** in the same breath, or you can't tell "laptop is blocking" from "phone
shell is restricted":

```bash
adb -s $D shell "echo -e 'GET / HTTP/1.0\r\n\r' | toybox nc -w 5 192.168.0.1 80 | head -1"   # router
adb -s $D shell "echo -e 'GET / HTTP/1.0\r\n\r' | toybox nc -w 5 1.1.1.1 80 | head -1"        # internet
```

Controls pass + laptop times out ⇒ the laptop is dropping the packets. Go to the firewall section.

## Firewall (the 2026-07-23 cause)

`ufw` is enabled (`ENABLED=yes` in `/etc/ufw/ufw.conf`) with **no allow rules** in
`/etc/ufw/user.rules` — default-deny-incoming, so every host-process port is dropped.

```bash
sudo ufw allow from 192.168.0.0/24 to any port 4005,4006 proto tcp
```

LAN only, not the internet. Reading the rules needs `sudo` too, so `ufw status` prompting for a
password is not a sign the firewall is off.

**The trap that makes this look like "not a firewall":** the Docker-hosted kokoro service on
**8880 is reachable from the phone** while 4005/4006 time out. Docker inserts its own
DNAT/FORWARD rules that bypass ufw's INPUT chain entirely, so containers stay reachable while
plain host processes get dropped. One port working proves nothing about the others. Compare
against another **host-process** port (Dropbox's 17500) instead — if that also times out, it's ufw.

## Wireless adb (S9+ is Android 10 — classic tcpip, no pairing code)

1. USB once: `adb tcpip 5555`
2. `adb connect 192.168.0.2:5555` — on "No route to host", ping the phone once to populate ARP, retry.
3. Unplug. Survives sleep; **resets on phone reboot** (redo step 1 over USB).

Push the URL straight to the phone (name the WiFi device explicitly — USB and WiFi both show up in
`adb devices`):

```bash
adb -s 192.168.0.2:5555 shell am start -a android.intent.action.VIEW -d "http://192.168.0.5:4005"
```

No-setup alternative: `qrencode -t ANSIUTF8 "http://192.168.0.5:4005"` and scan it.

## Page loads but there's no audio

The reader is on 4005; audio comes from 4006. The frontend resolves the TTS host from
`location.hostname` (it used to be hardcoded `localhost:4006`, which broke on the phone) — so a
loading page with dead audio almost always means **4006 is down or blocked** while 4005 is fine.
Check 4006 specifically; the two ports fail independently.

## Finding the phone if its IP moved

```bash
for i in $(seq 1 254); do (ping -c1 -W1 192.168.0.$i >/dev/null 2>&1 &); done; sleep 5
ip neigh show dev wlp3s0 | grep -v FAILED
```

Then probe 5555 to spot the phone: `timeout 2 bash -c 'echo > /dev/tcp/192.168.0.2/5555'`.
A router DHCP reservation avoids this entirely.
