import asyncio
import json
from app.core.workspace import current
from typing import List
from fastapi import WebSocket, WebSocketDisconnect


class TelemetryHub:
    """
    Manages active dashboard WebSocket connections and broadcasts real-time telemetry events.
    """

    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, event_type: str, data: dict):
        if not self.active_connections:
            return

        payload = json.dumps({
            "event_type": event_type,
            "data": data
        })

        disconnected = []
        for connection in self.active_connections.copy():
            if event_type != "TickReceived" and (current.get() is None or connection.state.workspace_id != current.get().id):
                continue
            try:
                await asyncio.wait_for(connection.send_text(payload), timeout=1)
            except Exception:
                disconnected.append(connection)

        for dead_conn in disconnected:
            self.disconnect(dead_conn)


telemetry_hub = TelemetryHub()
