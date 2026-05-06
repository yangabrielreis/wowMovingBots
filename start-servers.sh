#!/bin/bash
echo "Starting AzerothCore servers..."

cd "$HOME/azerothcore/env/dist/bin"

if pgrep -f "authserver" > /dev/null; then
  echo "authserver is already running"
else
  echo "Starting authserver..."
  nohup ./authserver > /tmp/authserver.log 2>&1 &
  echo "authserver started (PID: $!)"
fi

if pgrep -f "worldserver" > /dev/null; then
  echo "worldserver is already running"
else
  echo "Starting worldserver..."
  nohup ./worldserver < /dev/null > /tmp/worldserver.log 2>&1 &
  echo "worldserver started (PID: $!)"
fi

echo ""
echo "Waiting for servers to start..."
sleep 5

if nc -z 127.0.0.1 3724 2>/dev/null; then
  echo "authserver: OK (port 3724)"
else
  echo "authserver: NOT READY (port 3724)"
fi

if nc -z 127.0.0.1 8085 2>/dev/null; then
  echo "worldserver: OK (port 8085)"
else
  echo "worldserver: NOT READY (port 8085)"
fi

echo ""
echo "Server logs:"
echo "  authserver:  /tmp/authserver.log"
echo "  worldserver: /tmp/worldserver.log"
echo ""
echo "To stop: pkill -f authserver && pkill -f worldserver"
