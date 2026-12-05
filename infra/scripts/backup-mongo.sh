#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-dir)
      BACKUP_DIR="$2"
      shift 2
      ;;
    --retention-days)
      RETENTION_DAYS="$2"
      shift 2
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "${MONGODB_URI:-}" ]]; then
  echo "MONGODB_URI is required" >&2
  exit 1
fi

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
  echo "BACKUP_ENCRYPTION_KEY is required" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR%/}/mongo-oplog-${TIMESTAMP}.archive.gz.enc"
SHA_FILE="${OUT_FILE}.sha256"

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

cleanup_on_err() {
  rm -f "$OUT_FILE" "$SHA_FILE"
}
trap cleanup_on_err ERR

mongodump --uri="$MONGODB_URI" --oplog --archive --gzip \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -pass env:BACKUP_ENCRYPTION_KEY -out "$OUT_FILE"

CHECKSUM="$(sha256_file "$OUT_FILE")"
printf '%s  %s\n' "$CHECKSUM" "$(basename "$OUT_FILE")" > "$SHA_FILE"

if [[ -n "${BACKUP_S3_BUCKET:-}" ]]; then
  AWS_ARGS=()
  if [[ -n "${BACKUP_S3_ENDPOINT:-}" ]]; then
    AWS_ARGS+=(--endpoint-url "$BACKUP_S3_ENDPOINT")
  fi
  aws "${AWS_ARGS[@]}" s3 cp "$OUT_FILE" "s3://${BACKUP_S3_BUCKET}/$(basename "$OUT_FILE")"
  aws "${AWS_ARGS[@]}" s3 cp "$SHA_FILE" "s3://${BACKUP_S3_BUCKET}/$(basename "$SHA_FILE")"
fi

if [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] && [[ "$RETENTION_DAYS" -gt 0 ]]; then
  find "$BACKUP_DIR" -type f \( -name 'mongo-oplog-*.enc' -o -name 'mongo-oplog-*.enc.sha256' \) -mtime +"$RETENTION_DAYS" -delete
fi

echo "$OUT_FILE"
