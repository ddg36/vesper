import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from browser.cdp_gateway import CdpGateway


def test_batch_preserves_order_and_isolates_errors():
    gateway = CdpGateway()

    async def fake_call(method, params, **kwargs):
        if method == "Bad.fail":
            raise RuntimeError("fixture")
        await asyncio.sleep(0 if method == "Fast.get" else 0.01)
        return {"method": method, "params": params, "target": kwargs.get("target_id")}

    gateway.call = fake_call

    async def run():
        return await gateway.batch([
            {"id": "slow", "method": "Slow.get", "params": {"n": 1}, "target_id": "a"},
            {"id": "bad", "method": "Bad.fail"},
            {"id": "fast", "method": "Fast.get"},
        ])

    result = asyncio.run(run())
    assert [item["id"] for item in result] == ["slow", "bad", "fast"]
    assert [item["ok"] for item in result] == [True, False, True]
    assert result[0]["result"]["target"] == "a"
    assert result[1]["error"] == "fixture"


def test_sequence_does_not_stop_after_one_failed_call():
    gateway = CdpGateway()
    seen = []

    async def fake_call(method, params, **kwargs):
        seen.append(method)
        if method == "Bad.fail":
            raise RuntimeError("fixture")
        return {}

    gateway.call = fake_call
    result = asyncio.run(gateway.batch([
        {"method": "First.get"}, {"method": "Bad.fail"}, {"method": "Last.get"},
    ], mode="sequence"))
    assert seen == ["First.get", "Bad.fail", "Last.get"]
    assert [item["ok"] for item in result] == [True, False, True]

