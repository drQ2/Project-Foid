#!/usr/bin/env bash
# THIS FILE WAS COMPLETELY WRITTEN BY DEEPSEEK-V4-FLASH

# Start Foid-Chan in the FOREGROUND and stream all of its logs to this terminal.
#   - Logs print live here AND are saved to bot.log (via tee).
#   - Verbosity is controlled by config.json -> logging.level
#       error | warn | info | debug | trace   (trace = everything: prompts, history, thinking).
#   - Process id is saved to bot.pid (so ./stop.sh still works from another terminal).
#   - Press Ctrl+C to stop the bot.
# Usage:  ./start.sh

cd "$(dirname "$0")" || exit 1

# Already running? Don't start a second instance (would cause double replies).
if [ -f bot.pid ] && kill -0 "$(cat bot.pid)" 2>/dev/null; then
  echo "Foid-Chan is already running (PID $(cat bot.pid))."
  echo "Run ./stop.sh first if you want to restart it."
  exit 0
fi

echo "Starting Foid-Chan (foreground; Ctrl+C to stop). Streaming logs below + saving to bot.log"
echo "------------------------------------------------------------------------------------------"

# Run node in the foreground but pipe its output through tee so we both SEE it live and SAVE it.
# Process substitution keeps $! as node's own PID (not tee's) so stop.sh can target it.
node index.js > >(tee bot.log) 2>&1 &
bot_pid=$!
echo "$bot_pid" > bot.pid

# Forward Ctrl+C / termination to the bot so it shuts down cleanly, then clean up the PID file.
trap 'echo; echo "Stopping Foid-Chan (PID $bot_pid)..."; kill "$bot_pid" 2>/dev/null' INT TERM
wait "$bot_pid"
rm -f bot.pid
