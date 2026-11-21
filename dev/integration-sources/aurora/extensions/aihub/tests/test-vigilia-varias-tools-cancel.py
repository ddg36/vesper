import asyncio

import vigilia.router as router


async def main() -> None:
    request_id = "cancel-test-child"
    started = asyncio.Event()
    cancelled_inside = asyncio.Event()

    async def sleeper() -> None:
        started.set()
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            cancelled_inside.set()
            raise

    task = asyncio.create_task(sleeper())
    async with router._vigilia_lock:
        router._vigilia_inflight[request_id] = task
    await started.wait()

    result = await router.vigilia_cancelar.fn({
        "requestIds": [request_id, "not-running"],
    })

    assert result["ok"] is True, result
    assert result["cancelled"] == [request_id], result
    assert result["not_running"] == ["not-running"], result
    assert task.cancelled(), "the backend task must be truly cancelled"
    assert cancelled_inside.is_set(), "CancelledError must reach the running coroutine"
    assert request_id not in router._vigilia_inflight, "cancelled task must leave inflight map"
    assert any(
        getattr(route, "paths", set()) == {"/vigilia/cancelar"}
        for route in router.VIGILIA_ROUTES
    ), "cancel route must be registered"

    print("VIGILIA_VARIAS_TOOLS_CANCEL_OK")


if __name__ == "__main__":
    asyncio.run(main())
