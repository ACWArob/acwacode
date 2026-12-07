# Run kotrai on an always-on Ubuntu server

> **For your agent:** read this file and set it up for me.
> Run every step you can yourself, and stop at each **[HUMAN]** step until I've done it.

The result is an 8 GB Ubuntu 24.04 server that runs kotrai and your agent CLIs around the clock,
reachable only over your private [Tailscale](https://tailscale.com) network from your phone and
computers, with an optional Telegram bot.

## Rules for the agent

- Do the steps in order and run each step's check before moving on. Stop and report if one fails.
- **[HUMAN]** marks sign-ins, tokens, payments and approvals. Say what to do, then wait.
- Never ask for a password, token, pairing code or card number in chat. The human types it into the
  website or their own terminal. Never print `~/.t3/service.env`, pairing links or unfiltered kotrai
  logs (they contain a pairing token; use the command in step 11).
- Get a yes before creating, upgrading or deleting anything billable, and before installing software
  on the human's computer.
- This guide assumes you run on the human's Mac and reach the server over SSH. Blocks are labelled
  **Mac**, **Server** (the `kotrai` user) or **Server admin** (`ubuntu` on Lightsail, `root` on most
  other hosts). `kotrai` has no `sudo`, so agents running on the server cannot change the system.
- Shell variables do not survive between your commands. Write down these values and substitute them:
  `<region>` (such as `us-west-2`), `<public-ip>` and `<host>` (the server's Tailscale name,
  `something.tailnet-name.ts.net`).

Using Contabo or another VPS instead of AWS? Skip steps 1 and 2 and use
[Another VPS](#another-vps) in step 3.

## 1. Get AWS credits

AWS gives new accounts $100 of credit at sign-up and up to $100 more for trying services. The **Free
plan** cannot bill your card, but it closes the account when the credits run out or after 6 months,
whichever comes first.

The server below is a Lightsail `large_3_0` (8 GB) at about $44 a month, so $200 lasts about
4.5 months. $100 alone lasts a little over 2.

1. **[HUMAN]** Create a new account at <https://aws.amazon.com/free>. Enter your payment details and
   choose the **Free plan**. Existing AWS customers do not get these credits.
2. **[HUMAN]** Sign in to the console. On the console home, open **Explore AWS** and finish five of
   the activities ($20 each, $100 maximum). Delete anything an activity creates, such as an EC2
   instance or a database, so it does not eat your credit.
3. **[HUMAN]** Do not join AWS Organizations or set up Control Tower. Either one moves the account to
   the paid plan.

## 2. Sign in to the AWS CLI

**Mac.** With the human's approval, install
[AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) (2.32 or
newer, for `aws login`).

**[HUMAN]** Sign in to the AWS console in your default browser first. Then approve the sign-in that
this command opens:

```sh
aws login --region <region>
```

If the sign-in page says **Bad Request**, the browser has no live console session. Sign in to the
console in that same browser, then run the command again.

Check the plan and remaining credit. The type should be `FREE` and the status `ACTIVE`:

```sh
aws freetier get-account-plan-state --region us-east-1
```

Credit from the activities can take a while to appear. Months left is roughly the remaining amount
divided by 44. **[HUMAN]** Put a calendar reminder one month before the earlier of the expiry date
and the day the credit runs out, to do [step 12](#12-move-before-the-credits-end).

## 3. Create the server

**Mac.** Clone the code and put your public SSH key into a copy of
[launch.sh](../../scripts/server/launch.sh). If you have no key, create one with `ssh-keygen -t ed25519`.

```sh
git clone -b new-features https://github.com/ACWArob/acwacode.git
cd acwacode
sed "s|REPLACE_WITH_YOUR_MAC_PUBLIC_KEY|$(cat ~/.ssh/id_ed25519.pub)|" scripts/server/launch.sh > /tmp/launch.sh
```

The script adds the `kotrai` user, 4 GB of swap, a firewall that allows only SSH, Tailscale,
[Vite+](https://viteplus.dev) and a checkout at `~/acwacode`.

**[HUMAN]** Approve creating a server that costs about $44 a month in credit. Then:

```sh
aws lightsail create-instances --region <region> --availability-zone <region>a \
  --instance-names kotrai --blueprint-id ubuntu_24_04 --bundle-id large_3_0 \
  --user-data file:///tmp/launch.sh
```

Lightsail puts its own `/bin/sh` script in front of your user data. A `#!/bin/bash` line is ignored
and `set -o pipefail` fails, so keep `launch.sh` plain POSIX `sh` if you edit it.

Close the web port that Lightsail opens by default, once the instance is running:

```sh
aws lightsail close-instance-public-ports --region <region> --instance-name kotrai \
  --port-info fromPort=80,toPort=80,protocol=tcp
aws lightsail get-instance-port-states --region <region> --instance-name kotrai
```

Port 80 must not be open for IPv4 or IPv6. Port 22 stays open until step 5.

Get the address and the administrator key, then wait for the first boot to finish:

```sh
aws lightsail get-instance --region <region> --instance-name kotrai \
  --query instance.publicIpAddress --output text
(umask 077; aws lightsail download-default-key-pair --region <region> \
  --query privateKeyBase64 --output text > ~/.ssh/lightsail-<region>.pem)
ssh -o StrictHostKeyChecking=accept-new -i ~/.ssh/lightsail-<region>.pem ubuntu@<public-ip> \
  'sudo cloud-init status --wait; ls /home/kotrai/acwacode/package.json'
```

If the checkout is missing, read `/var/log/cloud-init-output.log`, then run the script by hand. It
is safe to repeat:

```sh
ssh -i ~/.ssh/lightsail-<region>.pem ubuntu@<public-ip> 'sudo sh -s' < /tmp/launch.sh
```

### Another VPS

**[HUMAN]** Buy an 8 GB Ubuntu 24.04 VPS (Contabo is one cheap option; check the current price). Add
your public key for `root`, and allow only inbound TCP 22 in the provider's firewall. Then, with
`/tmp/launch.sh` prepared as above:

```sh
ssh -o StrictHostKeyChecking=accept-new root@<public-ip> 'sh -s' < /tmp/launch.sh
```

## 4. Join Tailscale and turn on HTTPS

**[HUMAN]** Create a Tailscale account. Install Tailscale on your Mac and phone and sign in to the
same account on both. Keep **Use Tailscale DNS** on. In the
[admin console's DNS page](https://login.tailscale.com/admin/dns), enable **MagicDNS** and **HTTPS
Certificates**.

**Server admin** (over the public address). The command waits for the sign-in, so run it in the
background and read the link from its output:

```sh
sudo tailscale up --ssh --hostname=kotrai
```

**[HUMAN]** Open the sign-in link it prints. Then, on the admin console's **Machines** page, choose
**Disable key expiry** for the server so it does not drop off your network after a few months.

**Server admin:**

```sh
sudo ufw allow in on tailscale0
sudo tailscale serve --bg 3773
tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))'
```

The last line prints `<host>`. `tailscale serve` publishes `https://<host>` to your own devices
only. Do not use `tailscale funnel`, which makes it public.

Check from the Mac. Both must work before you continue:

```sh
ssh -o StrictHostKeyChecking=accept-new kotrai@<host> whoami
ssh -o StrictHostKeyChecking=accept-new ubuntu@<host> whoami   # root@<host> on other hosts
```

**[HUMAN]** If SSH prints a Tailscale approval link, open it.

## 5. Close public SSH

**Mac, Lightsail.** This closes every public port except SSH from the AWS console's browser
terminal, which stays as your way back in:

```sh
aws lightsail put-instance-public-ports --region <region> --instance-name kotrai \
  --port-infos fromPort=22,toPort=22,protocol=tcp,cidrListAliases=lightsail-connect
nc -z -G 5 <public-ip> 22 && echo STILL OPEN || echo closed
```

**Other hosts.** **[HUMAN]** Confirm the provider has a web console for recovery. Then run
`sudo ufw delete allow 22/tcp` on the server and remove the TCP 22 rule from the provider's firewall.

## 6. Build kotrai and run it as a service

Do not use `t3 service install`, `t3 up`, `t3 update` or an in-app server update on this machine.
They install the upstream T3 Code release, which crash-loops on this fork's data. The script below
builds your checkout and runs it as your own systemd user service. It is also your update command.

**Server** (`ssh kotrai@<host>`):

```sh
mkdir -p ~/bin ~/.t3
touch ~/.t3/service.env && chmod 600 ~/.t3/service.env

cat > ~/bin/kotrai-deploy <<'SCRIPT'
#!/bin/sh
# Pull, build and restart kotrai. Used for the first install and every update.
set -eu
export PATH="$HOME/.local/bin:$HOME/.local/share/vite-plus/bin:$HOME/.vite-plus/bin:$PATH"
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
cd "$HOME/acwacode"
git pull --ff-only
vp i --frozen-lockfile
vp run --filter t3 build
node_bin=$(vp exec node -p process.execPath)

mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user"
cat > "$HOME/.local/bin/t3" <<EOF
#!/bin/sh
exec "$node_bin" "$HOME/acwacode/apps/server/dist/bin.mjs" "\$@"
EOF
chmod 755 "$HOME/.local/bin/t3"

cat > "$HOME/.config/systemd/user/kotrai.service" <<EOF
[Unit]
Description=kotrai server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=%h
EnvironmentFile=-%h/.t3/service.env
Environment=PATH=$(dirname "$node_bin"):%h/.local/share/vite-plus/bin:%h/.vite-plus/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=NODE_ENV=production
ExecStart=$node_bin %h/acwacode/apps/server/dist/bin.mjs serve --lan --port 3773 --no-browser %h
Restart=always
RestartSec=5
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable kotrai
systemctl --user restart kotrai
for _ in $(seq 30); do
  curl -fs -o /dev/null http://127.0.0.1:3773/.well-known/t3/environment && echo "kotrai is up" && exit 0
  sleep 2
done
echo "kotrai did not answer; check the logs (step 11)" >&2
exit 1
SCRIPT
chmod 755 ~/bin/kotrai-deploy
~/bin/kotrai-deploy
```

The first build takes several minutes. Check from the Mac:

```sh
curl -fsS https://<host>/.well-known/t3/environment
```

The first HTTPS request can take a minute while Tailscale issues the certificate. The firewall keeps
the plain port 3773 off the public internet.

## 7. Add the health check

**Server.** Every 5 minutes this restarts kotrai if it stops answering:

```sh
cat > ~/bin/kotrai-healthcheck.sh <<'SCRIPT'
#!/bin/sh
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
since=$(systemctl --user show kotrai -p ActiveEnterTimestampMonotonic --value)
now=$(awk '{print int($1 * 1000000)}' /proc/uptime)
# Give a fresh start two minutes.
if systemctl --user is-active -q kotrai && [ $((now - ${since:-0})) -lt 120000000 ]; then exit 0; fi
for _ in 1 2 3; do
  curl -fs -m 10 -o /dev/null http://127.0.0.1:3773/.well-known/t3/environment && exit 0
  sleep 10
done
echo "$(date -Is) health check failed, restarting kotrai" >> "$HOME/.t3/healthcheck.log"
systemctl --user restart kotrai
SCRIPT
chmod 755 ~/bin/kotrai-healthcheck.sh
(crontab -l 2>/dev/null | grep -v kotrai-healthcheck
 echo '*/5 * * * * /home/kotrai/bin/kotrai-healthcheck.sh') | crontab -
crontab -l
```

## 8. Pair devices and link your Mac

### Pair

**Server admin:** `sudo apt-get install -y qrencode`

**Server:**

```sh
cat > ~/bin/kotrai-pair <<'SCRIPT'
#!/bin/sh
# Usage: kotrai-pair [device-name]. Prints a one-time link and QR code, valid 30 minutes.
set -eu
host=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
out=$("$HOME/.local/bin/t3" pair --ttl 30m --label "${1:-device}")
url=$(printf '%s\n' "$out" | sed -n "s#^Pairing URL: http://[^/]*/#https://$host/#p")
[ -n "$url" ] || { printf '%s\n' "$out"; exit 1; }
qrencode -t ANSIUTF8 "$url"
echo "$url"
SCRIPT
chmod 755 ~/bin/kotrai-pair
```

**[HUMAN]** In your own terminal, once per device, run `ssh -t kotrai@<host> bin/kotrai-pair phone`
(use a name for each device). With Tailscale on, scan the code with the phone, or open the link on a
computer. On a phone, add the page to the home screen. The link works once, so do not share it.

### Link your Mac

This is optional. After it, a device paired to the server also shows your Mac and its chats, and
agents on the server can work on the Mac while it is awake.

1. **Mac.** Install the kotrai app: see [Install as a Mac app](./kotrai.md#install-as-a-mac-app).
2. **[HUMAN]** In the Mac app, open **Settings → Sharing & access** and turn on **Network access**
   and **Tailscale HTTPS**.
3. **[HUMAN]** In **Settings → Labs**, turn on linked environments for both the Mac and the server.
4. **[HUMAN]** Decide on access. **Full access** lets agents on the server run anything on your Mac,
   and it is what makes your paired devices show the Mac automatically. Skip linking, and pair each
   device to the Mac separately, if you do not want that.
5. **[HUMAN]** In the Mac app, create a pairing link under **Settings → Sharing & access**. In kotrai
   at `https://<host>`, open **Settings → Environments → Linked environments**, choose **Link**,
   enter the Mac's `https://<mac-name>.<tailnet-name>.ts.net` address, paste the code and choose
   **Full access**.

Check on the server with `~/.local/bin/t3 environment list`: the Mac should say `reachable`. Links last 30 days,
so repeat step 5 to renew.

## 9. Install the agent CLIs and the browser

**Server.** Install only the agents the human has an account for:

```sh
export PATH="$HOME/.local/bin:$HOME/.local/share/vite-plus/bin:$HOME/.vite-plus/bin:$PATH"
curl -fsSL https://claude.ai/install.sh | bash
npm_bin="$(cd ~/acwacode && dirname "$(vp exec node -p process.execPath)")"
PATH="$npm_bin:$PATH" "$npm_bin/npm" install -g --prefix "$HOME/.local" \
  @openai/codex opencode-ai @google/gemini-cli
XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user restart kotrai
```

**[HUMAN]** Sign in from your own terminal (`ssh -t kotrai@<host>`). Follow the link each one prints:

- Claude: `claude auth login`
- Codex: `codex login --device-auth`
- OpenCode: `opencode auth login`
- Gemini in the terminal: `NO_BROWSER=true gemini`

**[HUMAN]** Then in kotrai, open **Settings → Providers** and select the server:

- Claude and Codex use the logins above. See [Codex](./providers-codex.md) if it shows signed out.
- For Gemini in kotrai, enable [Antigravity](./providers-antigravity.md), install its runtime and
  sign in. It has its own sign-in, separate from the `gemini` command.
- For OpenCode, choose **Add provider** and find it in the [ACP Registry](./providers-acp.md).

**Server.** Create a first project. The command prints the project's id, which step 10 uses:

```sh
mkdir -p ~/tasks && git init ~/tasks
~/.local/bin/t3 project add ~/tasks --title "Tasks"
```

Check: send a short message to each provider from a thread in that project.

### Browser for agents

First start a thread and ask the agent to open `https://example.com` in the browser. This downloads
Chromium. It may fail on missing libraries, which is expected.

**[HUMAN]** Approve the next command. It runs the build in `kotrai`'s folder as root, so run it now,
and again only after your own update, not after agents have edited `~/acwacode`. Then, **Server
admin:**

```sh
sudo /home/kotrai/.local/bin/t3 browser setup --base-dir /home/kotrai/.t3
```

Ask the agent to open the page again. It should work. The server's browser is not signed in to any of
your accounts.

## 10. Set up the Telegram bot

This is optional. The bot sends alerts to your phone and starts tasks from messages and voice notes.

**Server admin:** `sudo apt-get install -y ffmpeg`

**Server.** Add the settings, with your `<host>` and the id of the project from step 9, where new
Telegram tasks will go. The pair code is generated without being shown:

```sh
grep -q '^TELEGRAM_BOT_TOKEN=' ~/.t3/service.env || cat >> ~/.t3/service.env <<EOF
TELEGRAM_BOT_TOKEN=
TELEGRAM_KOTRAI_URL=https://<host>
TELEGRAM_PAIR_CODE=$(openssl rand -hex 16)
TELEGRAM_VOICE_PROJECT_ID=<project-id>
EOF
```

**[HUMAN]**

1. In Telegram, message **@BotFather**, send `/newbot` and follow the prompts.
2. In your own terminal, run `ssh -t kotrai@<host> nano .t3/service.env`, paste the token after
   `TELEGRAM_BOT_TOKEN=`, and save. Never paste it into a chat with an agent.

**Server:** `XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user restart kotrai`

**[HUMAN]**

1. In your own terminal, run `ssh kotrai@<host> grep PAIR_CODE .t3/service.env`. Send the bot
   `/start <that code>` in a private chat. Whoever pairs can approve requests and message your
   threads.
2. In kotrai, open **Settings → Projects**, select Tasks and choose its default **Model**.
3. For voice notes, open **Settings → Voice → Transcription**, select the server, download and select
   **Whisper Small**, and set acceleration to **CPU** under **Advanced**.
4. Open **Settings → General → Notifications** to set quiet hours (Mountain time by default).

Check: send the bot a short message, then a voice note. Each should answer **Sent to kotrai**. More
in [Receive Telegram notifications](./kotrai.md#receive-telegram-notifications).

## 11. Update

Run this when no agent is working on the server, because the restart stops running turns. Run it from
your Mac, not from a thread on the server:

```sh
ssh kotrai@<host> bin/kotrai-deploy
```

If it fails, fix the cause and run it again. To read the logs without the pairing token:

```sh
ssh kotrai@<host> "journalctl --user -u kotrai -n 100 | grep -vE 'oken|Pairing URL|App link|█|▀|▄'"
```

## 12. Move before the credits end

Do this at least a week early. If a Free plan account does close, AWS keeps its data for 90 days and
you can get it back by upgrading to the paid plan.

1. Follow [Another VPS](#another-vps), then step 4 with `--hostname=kotrai-new`, then
   [step 5](#5-close-public-ssh). Also install `qrencode` and `ffmpeg` there. Do not start kotrai on
   it yet.
2. Finish all turns. On the **old** server, stop the health check first so it cannot restart kotrai,
   then stop kotrai:

   ```sh
   crontab -l | grep -v kotrai-healthcheck | crontab -
   XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user disable --now kotrai
   ```

3. From the old server, copy the data. Keep every project at the same path. Add any other project
   folders you have, and leave out any listed here that you don't. `.claude` and `.codex` let agents
   resume their earlier sessions:

   ```sh
   cd ~
   rsync -aR -e 'ssh -o StrictHostKeyChecking=accept-new' --exclude .t3/tools --exclude .t3/caches \
     .t3 bin tasks .claude .codex kotrai@<new-host>:
   ```

4. On the new server, run `~/bin/kotrai-deploy`, repeat step 7, install and sign in to the CLIs
   (step 9), and repeat all of [Browser for agents](#browser-for-agents). Check your threads,
   projects and an agent turn.
5. **[HUMAN]** To keep the same address, remove the old server on Tailscale's **Machines** page and
   rename the new one to `kotrai`. Then run `sudo tailscale serve reset && sudo tailscale serve --bg 3773`
   on it, and `ssh-keygen -R <host>` on your Mac to forget the old server's key. Otherwise put the new address in `TELEGRAM_KOTRAI_URL`, restart kotrai, and pair devices
   again.
6. **[HUMAN]** Once everything works, approve deleting the old server so it stops using credit or
   money: `aws lightsail delete-instance --region <region> --instance-name kotrai`.
