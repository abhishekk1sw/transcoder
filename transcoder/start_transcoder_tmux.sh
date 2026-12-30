#!/bin/bash
# start_transcoder_tmux.sh
# Starts every transcoder service in its own pane of a detached tmux session.
# Runs from the folder this script lives in, wherever that is.
# Re-running while the session exists does nothing.

SESSION="transcoder"
WORKDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICES=(server.py file_alotter.py gpu_manager.py repackager_manager.py cpu_manager.py webhook_sender.py upload_manager.py)
# add catchup.py to the list if you use catchup packaging

# Find the virtualenv (env/, venv/ or .venv/)
VENV=""
for d in env venv .venv; do
    if [ -f "$WORKDIR/$d/bin/activate" ]; then VENV="$WORKDIR/$d"; break; fi
done
if [ -z "$VENV" ]; then
    echo "No virtualenv found in $WORKDIR (looked for env/, venv/, .venv/)."
    echo "Create it once with:"
    echo "  cd $WORKDIR && python3 -m venv env && env/bin/pip install -r requirements.txt"
    exit 1
fi

if [ ! -f "$WORKDIR/.env" ]; then
    echo "Warning: $WORKDIR/.env not found - copy .env.example to .env and set DB_PASSWORD."
fi

if tmux has-session -t "$SESSION" 2>/dev/null; then
    echo "Session '$SESSION' already exists. Skipping (tmux kill-session -t $SESSION to restart)."
    exit 0
fi

tmux new-session -d -s "$SESSION" -c "$WORKDIR"
for ((i = 1; i < ${#SERVICES[@]}; i++)); do
    tmux split-window -t "$SESSION" -c "$WORKDIR"
    tmux select-layout -t "$SESSION" tiled >/dev/null
done

for i in "${!SERVICES[@]}"; do
    tmux send-keys -t "$SESSION.$i" "cd '$WORKDIR' && source '$VENV/bin/activate' && python3 ${SERVICES[$i]}" C-m
done

echo "tmux session '$SESSION' started in $WORKDIR with ${#SERVICES[@]} panes (venv: $VENV)."
