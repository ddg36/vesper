"""No click by stale index, even if a React rerender moves its controls."""
import asyncio
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import builtin

def elem(idx, label, node, risky=False):
    return {"idx": idx, "ref": "e-" + label, "nodeId": node,
            "tag": "button", "texto": label, "href": "",
            "campo": False, "riesgoso": risky, "role": "button"}

old = {"url": "https://example.test/", "firma": "old",
       "elementos": [elem(0, "A", "node-a"), elem(1, "B", "node-b")], "texto": "Hi"}
swapped = {"url": old["url"], "firma": "new",
           "elementos": [elem(0, "B", "node-b"), elem(1, "A", "node-a")], "texto": "Hi"}
replaced = {"url": old["url"], "firma": "changed",
            "elementos": [elem(0, "B", "node-b"), elem(1, "A", "new-dom-node")], "texto": "Hi"}
caller = {"instancia": "identity-test", "usuario_id": 75}

async def main():
    state = [old]
    dispatched = []
    async def bridge(name, args, **kwargs):
        if name == "page_snapshot":
            return state[0]
        if name in ("page_act", "page_hover"):
            dispatched.append(args)
            return {"ok": True, "hecho": name, "ref": args.get("ref")}
        raise AssertionError(name)
    with patch.object(builtin, "ext_cmd", new=bridge), patch.object(
            builtin, "_duenio_workspace", return_value="identity-test"):
        assert (await builtin.browser_read({"tab_id": 55}, caller))["ok"]

        # Regression from user report: idx=0 used to silently click B after swap.
        state[0] = swapped
        r = await builtin.browser_click({"tab_id": 55, "idx": 0}, caller)
        assert r["ok"], r
        assert dispatched[-1]["ref"] == "e-A", dispatched
        assert dispatched[-1]["idx"] == 1
        assert dispatched[-1]["expectedNodeId"] == "node-a"
        assert dispatched[-1]["firma"] == "new"
        hover = await builtin.browser_hover({"tab_id": 55, "idx": 0}, caller)
        assert hover["ok"] and dispatched[-1]["ref"] == "e-A"
        assert dispatched[-1]["expectedNodeId"] == "node-a"

        state[0] = replaced
        before = len(dispatched)
        r = await builtin.browser_click({"tab_id": 55, "idx": 0}, caller)
        assert not r["ok"] and "cambió" in r["error"], r
        assert len(dispatched) == before

        state[0] = {"url": "https://different.test", "firma": "new", "elementos": old["elementos"]}
        r = await builtin.browser_click({"tab_id": 55, "ref": "e-A"}, caller)
        assert not r["ok"] and "URL" in r["error"], r

        state[0] = dict(old, elementos=[elem(0, "A", "node-a", risky=True), old["elementos"][1]])
        r = await builtin.browser_click({"tab_id": 55, "idx": 0}, caller)
        assert not r["ok"] and "aprobación" in r["error"], r
        r = await builtin.browser_click_confirm({"tab_id": 55, "idx": 0}, caller)
        assert r["ok"], r
        assert dispatched[-1]["aprobado"] is True

        assert not (await builtin.browser_click({"tab_id": 56, "idx": 0}, caller))["ok"]
        assert not (await builtin.browser_type({"tab_id": 55, "idx": 0, "texto": "x"}, caller))["ok"]

    print("BROWSER_STALE_INDEX_AND_RISK_GUARD_OK")


if __name__ == "__main__":
    asyncio.run(main())
