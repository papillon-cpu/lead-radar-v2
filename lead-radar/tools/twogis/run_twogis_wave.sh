#!/usr/bin/env bash
# Wave collection for 2GIS leads.
# Usage: ./run_twogis_wave.sh [cities.csv|city1,city2] [niches] [pages]
# Examples:
#   ./run_twogis_wave.sh kazan,moscow "стоматология,психолог" 2
#   ./run_twogis_wave.sh kazan "стоматология" 1
set -u

CITIES="${1:-kazan}"
NICHES="${2:-стоматология,психолог,автосервис}"
PAGES="${3:-2}"
IMPORT_URL="${TWOGIS_IMPORT_URL:-https://lead-radar.spru.run/api/leads/import}"
LOG_DIR="/workspace/logs"
WAVE_LOG="$LOG_DIR/twogis-wave-$(date +%Y%m%d-%H%M%S).log"
COLLECTOR="/workspace/twogis-collector/collect_twogis.mjs"

mkdir -p "$LOG_DIR"
echo "# wave start $(date -Iseconds) cities=$CITIES niches=$NICHES pages=$PAGES" | tee -a "$WAVE_LOG"

IFS=',' read -ra CITY_LIST <<< "$CITIES"
IFS=',' read -ra NICHE_LIST <<< "$NICHES"

for slug in "${CITY_LIST[@]}"; do
  slug="$(echo "$slug" | tr -d '[:space:]')"
  [ -z "$slug" ] && continue
  city_name="$(/home/sandbox/venv/bin/python - "$slug" <<'PY'
import json,sys
data=json.load(open('/workspace/twogis-collector/cities.json'))
row=data.get(sys.argv[1])
print(row['name'] if row else sys.argv[1])
PY
)"
  for niche in "${NICHE_LIST[@]}"; do
    niche="$(echo "$niche" | sed 's/^ *//;s/ *$//')"
    [ -z "$niche" ] && continue
    echo "== $(date -Iseconds) $city_name ($slug) / $niche" | tee -a "$WAVE_LOG"
    node "$COLLECTOR" --city "$city_name" --slug "$slug" --niches "$niche" \
      --pages "$PAGES" --page-size 50 --import-url "$IMPORT_URL" 2>&1 | tee -a "$WAVE_LOG"
  done
done

echo "# wave done $(date -Iseconds)" | tee -a "$WAVE_LOG"
echo "log: $WAVE_LOG"
