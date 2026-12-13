"""Bind the trading services to a server-selected workspace for one request or engine pass."""
from contextlib import contextmanager
from contextvars import ContextVar

current = ContextVar("trading_workspace", default=None)


@contextmanager
def using(workspace):
    token = current.set(workspace)
    try:
        yield
    finally:
        current.reset(token)


class Scoped:
    __slots__ = ("_field", "_default")

    def __init__(self, field, default):
        object.__setattr__(self, "_field", field)
        object.__setattr__(self, "_default", default)

    def _value(self):
        workspace = current.get()
        return getattr(workspace, self._field) if workspace is not None else self._default

    def __getattr__(self, name):
        return getattr(self._value(), name)

    def __setattr__(self, name, value):
        setattr(self._value(), name, value)

    def __call__(self, *args, **kwargs):
        return self._value()(*args, **kwargs)
