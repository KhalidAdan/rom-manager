# Installing on a Proxmox VM

From nothing to playing: a new VM, an https address on your tailnet, and an
empty library to add games to. About half an hour, most of it waiting.

Have ready: a login to Proxmox and to Tailscale, the Twitch client ID and secret
used to look games up ([how to get them](https://api-docs.igdb.com/#getting-started)),
and admin access to Pocket ID if you're signing in with it.

## 1. Make the VM

In Proxmox, click the node, then **Shell**. Check the node has room: 4 GB of
memory free, and 32 GB on the storage you'll use.

```sh
free -h && pvesm status
```

Paste this as one block. If your storage isn't called `local-lvm`, change the
first line.

```sh
STORAGE=local-lvm
IMAGE=/root/debian-13-generic-amd64.qcow2
VMID=$(pvesh get /cluster/nextid)
wget -O $IMAGE https://cloud.debian.org/images/cloud/trixie/latest/debian-13-generic-amd64.qcow2
qm create $VMID --name romstho --ostype l26 --cores 2 --memory 4096 \
  --cpu x86-64-v2-AES --net0 virtio,bridge=vmbr0 --scsihw virtio-scsi-single \
  --serial0 socket --vga serial0 --onboot 1
qm set $VMID --scsi0 $STORAGE:0,import-from=$IMAGE,discard=on
qm disk resize $VMID scsi0 32G
qm set $VMID --ide2 $STORAGE:cloudinit --boot order=scsi0 --ipconfig0 ip=dhcp
```

Then this line by itself. It asks for a password for the VM and starts it.

```sh
read -rsp "Password for the VM: " PW && qm set $VMID --ciuser romstho --cipassword "$PW" && unset PW && qm start $VMID
```

Wait a minute, then open the VM's console and log in as `romstho`. Press Enter
if it looks blank. Ctrl+O leaves it again.

```sh
qm terminal $VMID
```

Everything from here on runs inside the VM.

## 2. Put it on your tailnet

```sh
sudo apt update && sudo apt install -y ca-certificates curl git jq nano openssl
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --hostname=romstho
```

The last one prints a link. Open it and sign in with the account that should own
this server. Then give it its https address:

```sh
sudo tailscale serve --bg 5173
tailscale serve status
```

That shows the address, like `https://romstho.your-tailnet.ts.net`. It shows an
error page until step 4.

In the Tailscale admin console, find `romstho` under Machines and choose
**Disable key expiry**. Otherwise it drops off the tailnet in a few months.

## 3. Get the app and its settings

```sh
curl -fsSL https://get.docker.com | sudo sh
git clone https://github.com/KhalidAdan/rom-manager.git ~/rom-manager
cd ~/rom-manager
```

This writes the settings, with the address and a new secret filled in:

```sh
cat > .env <<EOF
APP_URL="https://$(tailscale status --json | jq -r '.Self.DNSName | rtrimstr(".")')"
DATABASE_URL="file:./prisma/dev.db"
SESSION_SECRET="$(openssl rand -base64 32)"
TWITCH_CLIENT_ID=""
TWITCH_SECRET=""
SIGN_IN="pocket-id"
POCKET_ID_URL=""
POCKET_ID_CLIENT_ID=""
POCKET_ID_CLIENT_SECRET=""
ADMINS=""
EOF
chmod 600 .env
```

**With Pocket ID:** add an OIDC client there. Leave *Public client* off and set
the callback URL to your address followed by `/sign-in/callback`. Use its allowed
groups to choose who may come in.

**With emails and passwords instead:** change `SIGN_IN` to `accounts` and leave
the Pocket ID lines empty.

Fill in the blanks. `ADMINS` is your Pocket ID username.

```sh
nano .env
```

## 4. Start it

```sh
sudo docker compose up --build -d
```

The first build takes several minutes. When it's done, this should say `200`:

```sh
curl -s -o /dev/null -w '%{http_code}\n' "$(grep -oP '^APP_URL="\K[^"]+' .env)"
```

If it doesn't, `sudo docker compose logs app` says why.

## 5. Sign in and add games

Open the address on your own computer and sign in **before telling anyone else**:
the first person in becomes the admin. It then asks for your ROM folder, uploads
the games in it, and looks up their art and details. Add more later from
**Settings**.

For everything else you play on, see
[Put it on your devices](household-setup.md#3-put-it-on-your-devices). If a device
can't open the address at all, check that it's on the tailnet and that the
tailnet's access rules let it reach `romstho` on port 443.

## 6. Back it up

In Proxmox: **Datacenter**, **Backup**, **Add**, then pick this VM, a nightly
schedule, and storage on a *different* machine. That covers the games, the saves
and the settings.

## Updating later

Take a Proxmox snapshot first, because updates can change the database. Then:

```sh
cd ~/rom-manager && git pull && sudo docker compose up --build -d
```

Run the same `docker compose` command after editing `.env`, because the address
is built into the app.
