# Run kotrai on an always-on Ubuntu server

Use an 8 GB Ubuntu 24.04 VPS for kotrai and your agent CLIs. Connect over Tailscale from your other devices.

## Create the host

Copy [launch.sh](../../scripts/server/launch.sh) and set `SSH_PUBLIC_KEY` to the contents of your Mac's public key, such as `~/.ssh/id_ed25519.pub`. Set `BRANCH` and `REPO_URL` if you use a different fork or branch.

**Lightsail.** Install AWS CLI v2 on your Mac. Sign in to the AWS console in your default browser, then run `aws login`. If the sign-in page says **Bad Request**, open an authenticated console session and retry. Use an availability zone in your chosen region.

```sh
aws lightsail create-instances --region us-west-2 --availability-zone us-west-2a \
  --instance-names kotrai --blueprint-id ubuntu_24_04 --bundle-id large_3_0 \
  --user-data file://launch.sh
```

In the Lightsail Networking tab, close public TCP port 80 on both IPv4 and IPv6. Keep public SSH available for setup. Lightsail prepends a `/bin/sh` wrapper to user data, so keep the launch script POSIX-compatible when editing it.

**Contabo or another Ubuntu VPS.** Choose an 8 GB Ubuntu 24.04 plan and allow inbound TCP 22 in the provider firewall. Supply the script as cloud-init user data if supported, or copy it to the host and run `sudo sh launch.sh` from the provider's administrator account. Keep other public inbound ports closed.

## Connect over Tailscale

From the provider console or administrator SSH session, run `sudo cloud-init status --wait` if you used user data. Then run `sudo tailscale up --ssh` and complete the sign-in it prints. Your tailnet policy must permit SSH to the `kotrai` and administrator accounts (typically `ubuntu` on Lightsail).

From your Mac on the same tailnet, run `ssh kotrai@<tailnet-hostname>` in a second terminal. For phone terminal access, connect the phone to the same tailnet and enter the same hostname and `kotrai` username in its SSH client.

## Build and start the service

Run as `kotrai`. Install Rust with [rustup](https://rustup.rs/) for the resource monitor. Use the checkout's build and archive commands to install the fork into the service's version directory.

```sh
export PATH="$HOME/.vite-plus/bin:$HOME/.cargo/bin:$PATH"
cd ~/acwacode
vp i --frozen-lockfile
export APP_VERSION="$(vp exec node -p 'require("./apps/server/package.json").version')-kotrai.$(date +%s).g$(git rev-parse --short HEAD)"
vp run --filter t3 build
vp run --filter t3 build:exe
vp run build:resource-monitor

arch=$(vp exec node -p 'process.arch')
monitor_dir=$(mktemp -d)
install -m 755 native/resource-monitor/target/release/t3-resource-monitor "$monitor_dir/"
vp exec node scripts/build-cli-archive.ts --platform linux --arch "$arch" \
  --version "$APP_VERSION" --resource-monitor-dir "$monitor_dir"
runtime="$HOME/.t3/runtime/versions/$APP_VERSION"
mkdir -p "$runtime"
tar -xzf "release-cli/t3-$APP_VERSION-linux-$arch.tar.gz" --strip-components=1 -C "$runtime"
"$runtime/t3" --version
printf '%s\n' "$APP_VERSION" > "$runtime/.install-complete"
mkdir -p ~/.local/bin
ln -sfn "$runtime/t3" ~/.local/bin/t3
~/.local/bin/t3 service install
~/.local/bin/t3 up --lan
```

To deploy a newer fork commit, repeat the build and service install from that checkout. On the administrator session, allow the app port only on the tailnet interface with `sudo ufw allow in on tailscale0 to any port 3773 proto tcp`. Use the tailnet hostname when [pairing your devices](./remote-access.md#pair-over-a-lan-or-private-network).

From the administrator account, run `sudo /home/kotrai/.local/bin/t3 browser setup --base-dir /home/kotrai/.t3` to prepare Ubuntu for the agents' headless browser. Kotrai downloads Chromium on first use. If that first launch reports missing libraries, rerun the setup command after the download.

As `kotrai`, run `crontab -e` and add this line. The check logs HTTP failures to the system journal under `kotrai-healthcheck`. Pass the HTTP URL as an argument if you changed the service port.

```cron
*/5 * * * * /home/kotrai/acwacode/scripts/server/healthcheck.sh
```

After verifying Tailscale SSH for both accounts and browser access from another device, run `sudo ufw delete allow 22/tcp` from the administrator session and close public TCP 22 in the provider firewall for IPv4 and IPv6. Keep provider console access for recovery.

## Move to another host

1. Prepare the replacement server and join it to Tailscale under a different hostname. Keep kotrai stopped there until the copy is complete.
2. Finish active turns and run `systemctl --user stop t3code.service` as `kotrai` on the old host. Copy the whole T3 home and each project folder over Tailscale. Keep project paths the same, including any repo worktrees. For example, from the old host:

   ```sh
   rsync -a ~/.t3/ kotrai@<new-tailnet-host>:~/.t3/
   rsync -a ~/projects/ kotrai@<new-tailnet-host>:~/projects/
   ```

3. Build and install the service on the replacement host, then sign in again to your agent CLIs as `kotrai`. Use the same CPU architecture or rebuild the copied runtime for the new architecture before starting it. Restore the health-check crontab and pair your devices to the replacement endpoint.
4. Verify your threads, project folders, and an agent turn on the new host. Delete the old VPS once the replacement is working.
