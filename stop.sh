#!/usr/bin/env bash
# ts uses the PID saved by start.sh; falls back to finding a stray
# "node index.js" if the PID file is missing.
# Usage:  ./stop.sh
# or you can just be a civilized person and use ctrl + c you fuckign loser

cd "$(dirname "$0")" || exit 1

stopped=0
if [ -f bot.pid ]; then
  PID="$(cat bot.pid)"
  if kill "$PID" 2>/dev/null; then
    echo "Stopped Foid-Chan (PID $PID)."
    stopped=1
  else
    echo "Tracked PID $PID was not running."
  fi
  rm -f bot.pid
fi

if [ "$stopped" -eq 0 ]; then
  echo "Looking for any running 'node index.js'..."
  if command -v powershell >/dev/null 2>&1; then
    powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { \$_.CommandLine -like '*index.js*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force; Write-Output ('Stopped PID ' + \$_.ProcessId) }"
  elif command -v pkill >/dev/null 2>&1; then
    pkill -f "node index.js" && echo "Stopped via pkill." || echo "Nothing to stop."
  else
    echo "Couldn't find a way to stop it automatically — stop node manually."
  fi
fi
