#!/usr/bin/env bash
set -euo pipefail

key=$(mktemp)
trap 'rm -f "$key"' EXIT
curl --fail --silent --show-error --location \
  https://www.postgresql.org/media/keys/ACCC4CF8.asc > "$key"
fingerprint=$(gpg --batch --show-keys --with-colons "$key" | awk -F: '
  $1 == "pub" { keys++ }
  $1 == "fpr" && !primary { primary = $10 }
  END { if (keys != 1) exit 1; print primary }
')
test "$fingerprint" = B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8
sudo install -m 0644 "$key" /usr/share/keyrings/commerce-pgdg.asc
echo 'deb [signed-by=/usr/share/keyrings/commerce-pgdg.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main' |
  sudo tee /etc/apt/sources.list.d/commerce-pgdg.list >/dev/null
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends postgresql-client-18 age
for tool in psql pg_dump pg_restore; do
  "/usr/lib/postgresql/18/bin/$tool" --version
done
