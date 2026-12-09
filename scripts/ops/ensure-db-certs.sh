#!/usr/bin/env bash
# Makes sure the database's TLS certificates exist, for the compose "certs"
# service, which runs this before the database starts on every `up`:
#
#   bash scripts/ops/ensure-db-certs.sh /certs
#
# - All of ca.crt, server.crt and server.key present, and the server
#   certificate valid for 30 more days: keeps them and changes nothing.
# - Anything missing, or the certificate about to expire: makes a new set
#   with make-db-certs.sh (a new CA and server certificate). The database,
#   setup and web all read the same folder, so they move to the new set
#   together when they restart.
#
# The CA's private key is deleted once the server certificate is signed: it is
# only needed to sign a new one, and a renewal makes a whole new CA instead.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR="${1:?usage: ensure-db-certs.sh <dir>}"
mkdir -p "$DIR"

if [[ -f "$DIR/ca.crt" && -f "$DIR/server.crt" && -f "$DIR/server.key" ]] &&
  openssl x509 -checkend $((30 * 24 * 3600)) -noout -in "$DIR/server.crt" > /dev/null 2>&1; then
  echo "Database certificates: kept (valid until $(openssl x509 -enddate -noout -in "$DIR/server.crt" | cut -d= -f2))."
  exit 0
fi

echo "Database certificates: missing or expiring, making a new set."
# rm -rf: an older compose file mounted these paths one file at a time, and
# Docker creates an empty directory in place of each file that is missing.
rm -rf "$DIR/ca.crt" "$DIR/ca.key" "$DIR/server.crt" "$DIR/server.key"
bash scripts/ops/make-db-certs.sh "$DIR" > /dev/null
rm -f "$DIR/ca.key"
echo "Database certificates: made (valid until $(openssl x509 -enddate -noout -in "$DIR/server.crt" | cut -d= -f2))."
