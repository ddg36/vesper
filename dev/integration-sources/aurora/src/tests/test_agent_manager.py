import asyncio
import tempfile
import unittest
from pathlib import Path
from tools import agent_manager as manager

URL = 'https://chatgpt.com/c/test-conversation'

class AgentManagerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old = manager.DB_PATH
        manager.DB_PATH = Path(self.temp.name) / 'agents.sqlite3'

    def tearDown(self):
        manager.DB_PATH = self.old
        self.temp.cleanup()

    def act(self, op, **kw):
        return manager._perform(op, kw)

    def test_persistence_authorization_and_no_false_dispatch(self):
        registered = self.act('register', agent_id='a', conversation_url=URL)
        base = dict(agent_id='a', conversation_url=URL, agent_token=registered['agent_token'])
        created = self.act('spawn', **base, instruction='Do task')
        self.assertFalse(created['dispatched'])
        task = dict(**base, task_id=created['task_id'])
        self.assertEqual(self.act('status', **task)['state'], 'pending')
        with self.assertRaises(PermissionError):
            self.act('complete', **task, task_token='wrong', success=True, result='fake')
        with self.assertRaises(PermissionError):
            self.act('complete', **{**task, 'agent_token': 'fake'}, task_token=created['task_token'], success=True, result='fake')
        with self.assertRaises(PermissionError):
            self.act('status', **{**task, 'conversation_url': 'https://chatgpt.com/c/other'})
        self.assertEqual(self.act('complete', **task, task_token=created['task_token'], success=True, result='done')['state'], 'completed')
        with self.assertRaises(ValueError):
            self.act('complete', **task, task_token=created['task_token'], success=False, result='overwrite')
        self.assertEqual(self.act('output', **task)['output'], 'done')
        self.assertEqual(len(self.act('list', **base)['tasks']), 1)

    def test_reject_bad_url_and_duplicate_agent(self):
        with self.assertRaises(ValueError):
            self.act('register', agent_id='a', conversation_url='http://example.com/c/1')
        self.act('register', agent_id='a', conversation_url=URL)
        with self.assertRaises(Exception):
            self.act('register', agent_id='a', conversation_url=URL)

    def test_join_timeout(self):
        reg = self.act('register', agent_id='a', conversation_url=URL)
        base = dict(agent_id='a', conversation_url=URL, agent_token=reg['agent_token'])
        created = self.act('spawn', **base, instruction='Later')
        response = asyncio.run(manager._handler('join', {**base, 'task_id': created['task_id'], 'timeout_s': 0.01}, {}))
        self.assertTrue(response['ok'])
        self.assertTrue(response['data']['timed_out'])
        self.assertEqual(response['data']['state'], 'pending')

if __name__ == '__main__':
    unittest.main()
