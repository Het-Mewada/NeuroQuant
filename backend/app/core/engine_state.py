from dataclasses import dataclass
from datetime import datetime
from typing import Optional


@dataclass
class EngineRuntimeState:
    entries_paused: bool = False
    emergency_stopped: bool = False
    circuit_breaker_tripped: bool = False
    circuit_breaker_reason: Optional[str] = None
    last_tick_at: Optional[datetime] = None
    ticks_processed: int = 0


engine_state = EngineRuntimeState()
