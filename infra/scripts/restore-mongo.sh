#!/usr/bin/env bash
set -euo pipefail

ARCHIVE_FILE=""
CONFIRM_RESTORE="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --file)
      ARCHIVE_FILE="$2"
      shift 2
      ;;
    --confirm-restore)
      CONFIRM_RESTORE="true"
      shift 1
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "$CONFIRM_RESTORE" != "true" ]]; then
  echo "Refusing destructive restore: pass --confirm-restore to proceed" >&2
  exit 1
fi

if [[ -z "$ARCHIVE_FILE" ]] || [[ ! -f "$ARCHIVE_FILE" ]]; then
  echo "Backup archive file is required and must exist" >&2
  exit 1
fi

SHA_FILE="${ARCHIVE_FILE}.sha256"
if [[ ! -f "$SHA_FILE" ]]; then
  echo "Checksum manifest not found: $SHA_FILE" >&2
  exit 1
fi

if [[ -z "${MONGODB_URI:-}" ]]; then
  echo "MONGODB_URI is required" >&2
  exit 1
fi

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
  echo "BACKUP_ENCRYPTION_KEY is required" >&2
  exit 1
fi

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

EXPECTED_HASH="$(awk '{print $1}' "$SHA_FILE")"
ACTUAL_HASH="$(sha256_file "$ARCHIVE_FILE")"

if [[ "$EXPECTED_HASH" != "$ACTUAL_HASH" ]]; then
  echo "SHA-256 checksum verification failed for $ARCHIVE_FILE" >&2
  exit 1
fi

openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass env:BACKUP_ENCRYPTION_KEY -in "$ARCHIVE_FILE" \
  | mongorestore --uri="$MONGODB_URI" --oplogReplay --archive --gzip --drop

echo "Restore verified and completed from $ARCHIVE_FILE"
