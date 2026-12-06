#!/bin/sh
# Lightsail prepends its own /bin/sh wrapper, so keep this script POSIX sh.
set -eu

SSH_PUBLIC_KEY='REPLACE_WITH_YOUR_MAC_PUBLIC_KEY'
BRANCH='new-features'
REPO_URL='https://github.com/ACWArob/acwacode.git'

if [ "$(id -u)" -ne 0 ]; then
  echo 'Run launch.sh as root.' >&2
  exit 1
fi
case "$SSH_PUBLIC_KEY" in
  ssh-*\ *|ecdsa-*\ *|sk-*\ *) ;;
  *) echo 'Set SSH_PUBLIC_KEY to the contents of your .pub file.' >&2; exit 1 ;;
esac

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y build-essential ca-certificates cron curl git libatomic1 openssh-server patchelf rsync ufw

if ! id kotrai >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash kotrai
fi
install -d -m 700 -o kotrai -g kotrai /home/kotrai/.ssh
authorized_keys=/home/kotrai/.ssh/authorized_keys
touch "$authorized_keys"
chmod 600 "$authorized_keys"
chown kotrai:kotrai "$authorized_keys"
if ! grep -Fxq -- "$SSH_PUBLIC_KEY" "$authorized_keys"; then
  printf '%s\n' "$SSH_PUBLIC_KEY" >> "$authorized_keys"
fi

swapfile=/swapfile
if [ ! -e "$swapfile" ]; then
  (umask 077; fallocate -l 4G "$swapfile")
  mkswap "$swapfile"
fi
if ! swapon --noheadings --raw --show=NAME | grep -Fxq "$swapfile"; then
  swapon "$swapfile"
fi
if ! grep -Eq '^/swapfile[[:space:]]' /etc/fstab; then
  printf '%s\n' '/swapfile none swap sw 0 0' >> /etc/fstab
fi

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw --force enable

installer=$(mktemp)
trap 'rm -f "$installer"' 0
if ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh -o "$installer"
  sh "$installer"
fi
systemctl enable --now tailscaled cron
loginctl enable-linger kotrai

if [ ! -x /home/kotrai/.vite-plus/bin/vp ]; then
  curl -fsSL https://vite.plus -o "$installer"
  runuser -u kotrai -- env CI=1 bash < "$installer"
fi
if [ ! -d /home/kotrai/acwacode/.git ]; then
  runuser -u kotrai -- git clone --branch "$BRANCH" "$REPO_URL" /home/kotrai/acwacode
fi
