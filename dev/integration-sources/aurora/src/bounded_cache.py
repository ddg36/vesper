"""In-process LRU values with retained-byte budgets and one active TTL timer.

Values must not be mutated after insertion. Accounting includes Python object
sizes (not just encoded character counts); it is a retention budget, not RSS.
The cache belongs to its asyncio event loop, like the tool state using it.
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import MutableMapping
import sys
import time
import weakref

_caches: weakref.WeakSet = weakref.WeakSet()


def retained_size(value, seen=None) -> int:
    seen = set() if seen is None else seen
    identity = id(value)
    if identity in seen:
        return 0
    seen.add(identity)
    size = sys.getsizeof(value)
    if isinstance(value, dict):
        size += sum(retained_size(k, seen) + retained_size(v, seen) for k, v in value.items())
    elif isinstance(value, (list, tuple, set, frozenset)):
        size += sum(retained_size(item, seen) for item in value)
    return size


class BoundedTTLCache(MutableMapping):
    __hash__ = object.__hash__

    def __init__(self, *, max_bytes: int, max_entries: int, ttl: float, clock=time.monotonic):
        if max_bytes <= 0 or max_entries <= 0 or ttl <= 0:
            raise ValueError("cache limits must be positive")
        self.max_bytes, self.max_entries, self.ttl = max_bytes, max_entries, ttl
        self._clock = clock
        self._items = OrderedDict()
        self.bytes_used = 0
        self._timer = None
        self._timer_loop = None
        _caches.add(self)

    def _drop(self, key):
        value, expires, size = self._items.pop(key)
        self.bytes_used -= size
        return value

    def expire(self):
        now = self._clock()
        for key, (_, expires, _) in list(self._items.items()):
            if expires <= now:
                self._drop(key)
        self._schedule()

    def _tick(self):
        self._timer = None
        self.expire()

    def _schedule(self):
        if not self._items:
            if self._timer:
                self._timer.cancel()
            self._timer = self._timer_loop = None
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        if self._timer and self._timer_loop is loop and not self._timer.cancelled():
            return
        if self._timer:
            self._timer.cancel()
        delay = max(0, min(item[1] for item in self._items.values()) - self._clock())
        self._timer_loop = loop
        self._timer = loop.call_later(delay, self._tick)

    def __getitem__(self, key):
        value, expires, _ = self._items[key]
        if expires <= self._clock():
            self._drop(key)
            self._schedule()
            raise KeyError(key)
        self._items.move_to_end(key)
        return value

    def __setitem__(self, key, value):
        size = retained_size((key, value)) + 128  # bounded entry/OrderedDict overhead
        if size > self.max_bytes:
            raise ValueError("result exceeds the cache byte budget")
        self.expire()
        if key in self._items:
            self._drop(key)
        while self._items and (len(self._items) >= self.max_entries or self.bytes_used + size > self.max_bytes):
            self._drop(next(iter(self._items)))
        self._items[key] = (value, self._clock() + self.ttl, size)
        self.bytes_used += size
        self._schedule()

    def __delitem__(self, key):
        self._drop(key)
        self._schedule()

    def __iter__(self):
        self.expire()
        return iter(tuple(self._items))

    def __len__(self):
        self.expire()
        return len(self._items)

    def discard_where(self, predicate):
        for key, (value, _, _) in list(self._items.items()):
            if predicate(value):
                self._drop(key)
        self._schedule()

    def clear(self):
        self._items.clear()
        self.bytes_used = 0
        self._schedule()


def clear_runtime_caches():
    """Shutdown hook: release cached results and cancel maintenance timers."""
    for cache in tuple(_caches):
        cache.clear()
