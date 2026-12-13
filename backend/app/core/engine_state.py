import asyncio
import json
from app.models.database import RuntimeConfigDB
from dataclasses import dataclass
from datetime import datetime
from typing import Optional


@dataclass
class EngineRuntimeState:
    entries_paused: bool = False
    emergency_stopped: bool = False
    flatten_pending: bool = False
    circuit_breaker_tripped: bool = False
    circuit_breaker_reason: Optional[str] = None
    last_tick_at: Optional[datetime] = None
    ticks_processed: int = 0


engine_state = EngineRuntimeState()

# A single operator and engine share one serial write path in this service.
write_lock = asyncio.Lock()
CONTROL_KEY = "engine_controls"


async def persist_controls(session, state=engine_state, **changes):
    values = {key: getattr(state, key) for key in
              ("entries_paused", "emergency_stopped", "flatten_pending", "circuit_breaker_tripped", "circuit_breaker_reason")}
    values.update(changes)
    await session.merge(RuntimeConfigDB(key=CONTROL_KEY, value=json.dumps(values)))
    await session.commit()
    for key, value in values.items():
        setattr(state, key, value)
