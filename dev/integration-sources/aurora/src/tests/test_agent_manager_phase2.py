import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock
from tools import agent_manager as manager

URL = 'https://chatgpt.com/c/6ae16725-23cc-83e8-a4b1-b4b0a5506d2a'
OTHER_URL = 'https://chatgpt.com/c/00000000-0000-0000-0000-000000000000'

class AgentManagerPhase2Tests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_db = manager.DB_PATH
        self.db_file = Path(self.temp.name) / 'agents.sqlite3'
        manager.DB_PATH = self.db_file

    def tearDown(self):
        manager.DB_PATH = self.old_db
        self.temp.cleanup()

    def act(self, op, **kw):
        return manager._perform(op, kw)

    def async_act(self, op, **kw):
        return asyncio.run(manager._handler(op, kw, {}))

    def test_unauthorized_complete_rejections(self):
        reg = self.act('register', agent_id='subagent_secure', conversation_url=URL)
        base = dict(agent_id='subagent_secure', conversation_url=URL, agent_token=reg['agent_token'])
        spawned = self.act('spawn', **base, instruction='Secure calculation')
        task_id = spawned['task_id']
        task_token = spawned['task_token']

        # 1. Reject invalid task_token
        with self.assertRaises(PermissionError):
            self.act('complete', **base, task_id=task_id, task_token='bad_task_tok', success=True, result='hack')

        # 2. Reject invalid agent_token
        with self.assertRaises(PermissionError):
            self.act('complete', agent_id='subagent_secure', conversation_url=URL, agent_token='bad_agent_tok',
                     task_id=task_id, task_token=task_token, success=True, result='hack')

        # 3. Reject wrong conversation URL (identity origin mismatch)
        with self.assertRaises(PermissionError):
            self.act('complete', agent_id='subagent_secure', conversation_url=OTHER_URL, agent_token=reg['agent_token'],
                     task_id=task_id, task_token=task_token, success=True, result='hack')

        # 4. Reject non-existent task_id
        with self.assertRaises((LookupError, KeyError)):
            self.act('complete', **base, task_id='nonexistent_id', task_token=task_token, success=True, result='hack')

        # 5. Successfully complete once
        res = self.act('complete', **base, task_id=task_id, task_token=task_token, success=True, result='approved')
        self.assertEqual(res['state'], 'completed')

        # 6. Reject attempting to complete an already finalized task
        with self.assertRaises(ValueError):
            self.act('complete', **base, task_id=task_id, task_token=task_token, success=True, result='second_call')

    def test_double_task_independent_lifecycle(self):
        reg = self.act('register', agent_id='agent_multi', conversation_url=URL)
        base = dict(agent_id='agent_multi', conversation_url=URL, agent_token=reg['agent_token'])

        t1 = self.act('spawn', **base, instruction='Task 1: analyze dataset')
        t2 = self.act('spawn', **base, instruction='Task 2: generate summary')

        self.assertNotEqual(t1['task_id'], t2['task_id'])
        self.assertNotEqual(t1['task_token'], t2['task_token'])

        # Both initially pending
        s1 = self.act('status', **base, task_id=t1['task_id'])
        s2 = self.act('status', **base, task_id=t2['task_id'])
        self.assertEqual(s1['state'], 'pending')
        self.assertEqual(s2['state'], 'pending')

        # Complete T2 first (with failure)
        self.act('complete', **base, task_id=t2['task_id'], task_token=t2['task_token'],
                 success=False, error='OOM error during summarization')

        # T1 is still pending
        s1_after = self.act('status', **base, task_id=t1['task_id'])
        s2_after = self.act('status', **base, task_id=t2['task_id'])
        self.assertEqual(s1_after['state'], 'pending')
        self.assertEqual(s2_after['state'], 'failed')

        # Complete T1 now
        self.act('complete', **base, task_id=t1['task_id'], task_token=t1['task_token'],
                 success=True, result='Analysis complete: 42 records')

        s1_final = self.act('status', **base, task_id=t1['task_id'])
        self.assertEqual(s1_final['state'], 'completed')
        self.assertEqual(s1_final['output'], 'Analysis complete: 42 records')

        # Output tool verification
        out1 = self.act('output', **base, task_id=t1['task_id'])
        out2 = self.act('output', **base, task_id=t2['task_id'])
        self.assertEqual(out1['output'], 'Analysis complete: 42 records')
        self.assertEqual(out2['output'], 'OOM error during summarization')

        # List shows both
        task_list = self.act('list', **base)
        self.assertEqual(len(task_list['tasks']), 2)

    def test_sqlite_persistence_and_mcp_restart_recovery(self):
        reg = self.act('register', agent_id='persist_agent', conversation_url=URL)
        base = dict(agent_id='persist_agent', conversation_url=URL, agent_token=reg['agent_token'])
        spawned = self.act('spawn', **base, instruction='Persistence task')
        task_id = spawned['task_id']
        task_token = spawned['task_token']

        # Emulate server shutdown and fresh process starting up with the same SQLite DB file
        fresh_db_path = Path(self.db_file)
        self.assertTrue(fresh_db_path.exists())

        # Calling manager._perform using fresh connection
        status_recovered = manager._perform('status', dict(**base, task_id=task_id))
        self.assertEqual(status_recovered['task_id'], task_id)
        self.assertEqual(status_recovered['state'], 'pending')

        # Can complete after recovery
        completed = manager._perform('complete', dict(
            **base,
            task_id=task_id,
            task_token=task_token,
            success=True,
            result='Recovered and completed successfully'
        ))
        self.assertEqual(completed['state'], 'completed')

        # Output survives
        out = manager._perform('output', dict(**base, task_id=task_id))
        self.assertEqual(out['output'], 'Recovered and completed successfully')

    def test_dynamic_tab_resolution_and_tab_change(self):
        # 1. Subagent tab is originally 383227199
        tabs_state_1 = {
            'tabs': [
                {'id': 11111, 'url': 'https://google.com'},
                {'id': 383227199, 'url': URL}
            ]
        }
        with patch.object(manager, '_call_ext_cmd', return_value=tabs_state_1):
            tab = asyncio.run(manager._resolve_tab_for_url(URL))
            self.assertIsNotNone(tab)
            self.assertEqual(tab['id'], 383227199)

        # 2. User reopens or moves tab, new tab ID is 999888
        tabs_state_2 = {
            'tabs': [
                {'id': 999888, 'url': URL + '?model=gpt-4o'},
                {'id': 22222, 'url': 'https://github.com'}
            ]
        }
        with patch.object(manager, '_call_ext_cmd', return_value=tabs_state_2):
            tab_new = asyncio.run(manager._resolve_tab_for_url(URL))
            self.assertIsNotNone(tab_new)
            self.assertEqual(tab_new['id'], 999888)

    def test_disconnect_and_retry_backoff(self):
        attempts = 0
        def fake_ext_cmd(cmd, payload, *args, **kwargs):
            nonlocal attempts
            attempts += 1
            if cmd == 'tabs_list':
                return {'tabs': [{'id': 777, 'url': URL}]}
            if cmd == 'cdp_deliver':
                op = payload.get('op')
                if op == 'generation_state':
                    if attempts < 3:
                        raise RuntimeError('Extension temporarily disconnected')
                    return {'generating': False, 'conversation': URL}
                if op in ('text', 'submit'):
                    return {'ok': True}
            return {}

        with patch.object(manager, '_call_ext_cmd', side_effect=fake_ext_cmd), \
             patch('asyncio.sleep', return_value=None):
            reg = self.act('register', agent_id='retry_agent', conversation_url=URL)
            base = dict(agent_id='retry_agent', conversation_url=URL, agent_token=reg['agent_token'])
            resp = self.async_act('spawn', **base, instruction='Retry instruction')
            self.assertTrue(resp['ok'])
            spawned = resp['data']
            self.assertTrue(spawned['dispatched'])
            self.assertEqual(spawned['tab_id'], 777)
            self.assertGreaterEqual(attempts, 3)

    def test_agent_mode_vs_subagent_mode_and_parent_notification(self):
        reg = self.act('register', agent_id='root_orchestrator', conversation_url=URL)
        base = dict(agent_id='root_orchestrator', conversation_url=URL, agent_token=reg['agent_token'])

        # 1. Spawn en modo agente normal / completo (autónomo)
        full_agent_task = self.act('spawn', **base, instruction='Misión autónoma completa')
        self.assertEqual(full_agent_task['mode'], 'agent')
        self.assertIsNone(full_agent_task['parent_id'])

        # Completar modo agente completo
        res_full = self.act(
            'complete', **base,
            task_id=full_agent_task['task_id'],
            task_token=full_agent_task['task_token'],
            success=True,
            result='Misión completada por agente autónomo'
        )
        self.assertEqual(res_full['state'], 'completed')
        self.assertEqual(res_full['mode'], 'agent')
        self.assertNotIn('notified_parent', res_full)

        # 2. Spawn en modo subagente (delegado por el agente invocador)
        sub_task = self.act(
            'spawn', **base,
            instruction='Subtarea analítica delegada',
            mode='subagent',
            parent_id='parent_agent_alpha'
        )
        self.assertEqual(sub_task['mode'], 'subagent')
        self.assertEqual(sub_task['parent_id'], 'parent_agent_alpha')

        # Completar modo subagente: debe generar notificación para parent_id
        res_sub = self.act(
            'complete', **base,
            task_id=sub_task['task_id'],
            task_token=sub_task['task_token'],
            success=True,
            result='Subtarea concluida: 15 ítems validados'
        )
        self.assertEqual(res_sub['state'], 'completed')
        self.assertEqual(res_sub['mode'], 'subagent')
        self.assertEqual(res_sub['notified_parent'], 'parent_agent_alpha')

        # Verificar eventos en BD: notify_parent debe existir para el agente padre
        db = manager._db()
        try:
            events = db.execute(
                "SELECT * FROM agent_events WHERE task_id = ? AND event_type = 'notify_parent'",
                (sub_task['task_id'],)
            ).fetchall()
            self.assertEqual(len(events), 1)
            self.assertEqual(events[0]['parent_id'], 'parent_agent_alpha')
        finally:
            db.close()

    def test_subagent_cannot_spawn_nested_agents(self):
        reg = self.act('register', agent_id='subagent_worker', conversation_url=URL)
        base = dict(agent_id='subagent_worker', conversation_url=URL, agent_token=reg['agent_token'])

        with self.assertRaises(PermissionError):
            self.act(
                'spawn', **base,
                instruction='Intento de spawn no permitido',
                caller_role='subagent'
            )

if __name__ == '__main__':
    unittest.main()
