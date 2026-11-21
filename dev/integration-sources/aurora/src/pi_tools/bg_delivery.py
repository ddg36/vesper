"""Verified CDP delivery of explicitly addressed background-job completions.

An uncertain submit is never retried automatically. Only a user turn containing
the unique marker is proof of delivery; an ACK is written after that evidence.
"""
import asyncio
import logging

from .bg_notifications import (
    acknowledge, claim_deliveries, mark_submission_attempted, retry_delivery,
)

log = logging.getLogger("aurora.bg-delivery")


async def _deliver(event, attempted):
    from tools.agent_manager import _call_ext_cmd, _resolve_tab_for_url, _url
    from .bg_jobs import _conversation_url

    task_id = event["taskId"]
    owner = event["sessionKey"]
    url = _conversation_url(event.get("conversationUrl"))
    if not url:
        raise ValueError("completion has no explicit ChatGPT destination")

    tab = await _resolve_tab_for_url(url)
    if not tab or not isinstance(tab.get("id"), int):
        raise RuntimeError("exact origin ChatGPT tab not connected")
    tab_id = tab["id"]
    target = {"urlFragment": "chatgpt.com", "tabId": tab_id, "targetUrl": url}
    async def call(op, payload=None):
        arguments = {**target, "op": op}
        if payload is not None:
            arguments["payload"] = payload
        result = await _call_ext_cmd("cdp_deliver", arguments, timeout=12)
        # /ext/cmd unwraps the CDP ok envelope, so successful data has no
        # ok field; errors are raised by _call_ext_cmd before reaching here.
        if not isinstance(result, dict) or not result or result.get("error"):
            raise RuntimeError(f"CDP {op} not confirmed: {str(result)[:180]}")
        return result

    async def check_conversation():
        result = await call("conversation")
        if _url(result.get("url") or "") != _url(url) or result.get("provider") != "chatgpt":
            raise RuntimeError("CDP conversation identity mismatch")
        if any(m.get("role") == "user" and marker in str(m.get("content") or "")
               for m in result.get("messages", [])):
            return True
        # Some ChatGPT versions render turns in the main region while the
        # relay adapter temporarily returns an empty messages array. In that
        # case require visible rendered text AND an empty composer, tied to
        # the exact tab/URL, never a draft alone.
        composer = await call("composer")
        if str(composer.get("texto") or "").strip():
            return False
        raw = await call("read_raw")
        return marker in str(raw.get("texto") or "")

    marker = f"[AURORA_BG_DONE {task_id}]"
    if await check_conversation():
        return acknowledge(task_id, owner)

    if attempted:
        raise RuntimeError("submit outcome uncertain; awaiting proof in chat history (no automatic resend)")

    state = await call("generation_state")
    if (_url(state.get("href") or "") != _url(url)
            or state.get("provider") != "chatgpt"):
        raise RuntimeError("generation-state conversation identity mismatch")
    if state.get("generating") is not False:
        raise RuntimeError("origin chat generating or state uncertain")

    composer = await call("composer")
    draft = str(composer.get("texto") or "")
    if draft.strip() and marker not in draft:
        raise RuntimeError("origin composer contains an unrelated draft")

    message = (
        f"{marker}\nBackground task completed. "
        f"Status: {event.get('status')}; exit code: {event.get('exitCode')}. "
        f"Use aurora.process.status and aurora.process.output for details. "
        f"Do not execute a new command just because this notice arrived."
    )
    if marker not in draft:
        await call("text", message)

    state = await call("generation_state")
    if (_url(state.get("href") or "") != _url(url)
            or state.get("provider") != "chatgpt"
            or state.get("generating") is not False):
        raise RuntimeError("chat started generating during draft; submit deferred")

    # Persist before irreversible submit. In the face of an ambiguous network
    # failure we will never create duplicate user messages.
    mark_submission_attempted(task_id)
    submitted = await call("submit")
    if submitted.get("via") == "cdp_already_consumed":
        raise RuntimeError("submit reported already consumed; awaiting history proof")

    for pause in (0.2, 0.4, 1):
        await asyncio.sleep(pause)
        if await check_conversation():
            return acknowledge(task_id, owner)
    raise RuntimeError("submit accepted but user turn not yet verifiable")


async def deliver_pending_once(limit=3):
    claimed = await asyncio.to_thread(claim_deliveries, limit)
    result = {"claimed": len(claimed), "delivered": [], "deferred": []}
    for event, attempt_number, attempted in claimed:
        task_id = event["taskId"]
        try:
            confirmed = await _deliver(event, attempted)
            if confirmed:
                result["delivered"].append(task_id)
            else:
                raise RuntimeError("outbox acknowledgment refused")
        except Exception as exc:
            await asyncio.to_thread(retry_delivery, task_id, str(exc), attempt_number)
            result["deferred"].append({"taskId": task_id, "reason": str(exc)[:160]})
            log.info("Background completion %s queued for retry: %s", task_id, exc)
    return result
