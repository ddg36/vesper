import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

from tools import agent_manager as manager
from tools.builtin import register_builtin_tools
import tools.vesper_bridge
from tools.registry import ToolContract, register, get_tool

URL = 'https://chatgpt.com/c/6ae16725-23cc-83e8-a4b1-b4b0a5506d2a'


class SubagentCapabilitiesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_db = manager.DB_PATH
        self.db_file = Path(self.temp.name) / 'agents.sqlite3'
        manager.DB_PATH = self.db_file
        register_builtin_tools()
        manager.register_agent_tools()

    def tearDown(self):
        manager.DB_PATH = self.old_db
        self.temp.cleanup()

    def _setup_task(self, allowed_tools='*'):
        reg = manager._perform('register', {'agent_id': 'agent_root', 'conversation_url': URL})
        agent_token = reg['agent_token']
        spawned = manager._perform('spawn', {
            'agent_id': 'agent_root',
            'agent_token': agent_token,
            'conversation_url': URL,
            'instruction': 'Perform analysis and append notes',
            'mode': 'subagent',
            'parent_id': 'orchestrator_main',
            'allowed_tools': allowed_tools,
        })
        return {
            'agent_id': 'agent_root',
            'agent_token': agent_token,
            'task_id': spawned['task_id'],
            'task_token': spawned['task_token'],
        }

    def test_subagent_tools_listing_and_filtering(self):
        ctx = self._setup_task()
        resp = asyncio.run(manager.subagent_tools_handler({
            'task_id': ctx['task_id'],
            'task_token': ctx['task_token'],
        }, {}))
        self.assertTrue(resp['ok'])
        tools = resp['tools']
        tool_names = {t['name'] for t in tools}

        # Check standard categories and tools present
        self.assertIn('bash', tool_names)
        self.assertIn('vesper_scratchpad_append', tool_names)
        self.assertIn('aurora.control.status', tool_names)

        # Check forbidden tools excluded
        self.assertNotIn('aurora.agent.register', tool_names)
        self.assertNotIn('aurora.agent.spawn', tool_names)
        self.assertNotIn('subagent.spawn', tool_names)

        # Category filter test
        scratchpad_resp = asyncio.run(manager.subagent_tools_handler({
            'task_id': ctx['task_id'],
            'task_token': ctx['task_token'],
            'category': 'scratchpad',
        }, {}))
        self.assertTrue(scratchpad_resp['ok'])
        for t in scratchpad_resp['tools']:
            self.assertEqual(t['category'], 'scratchpad')

    def test_subagent_call_token_validation(self):
        ctx = self._setup_task()

        # 1. Invalid task token
        with self.assertRaises(PermissionError):
            asyncio.run(manager.subagent_call_handler({
                'task_id': ctx['task_id'],
                'task_token': 'wrong_token',
                'tool': 'bash',
                'arguments': {'command': 'echo 1'},
            }, {}))

        # 2. Non-existent task ID
        with self.assertRaises(LookupError):
            asyncio.run(manager.subagent_call_handler({
                'task_id': 'nonexistent_task',
                'task_token': ctx['task_token'],
                'tool': 'bash',
                'arguments': {'command': 'echo 1'},
            }, {}))

    def test_subagent_call_forbidden_tools(self):
        ctx = self._setup_task()

        # Cannot spawn subagents
        res = asyncio.run(manager.subagent_call_handler({
            'task_id': ctx['task_id'],
            'task_token': ctx['task_token'],
            'tool': 'subagent.spawn',
            'arguments': {},
        }, {}))
        self.assertFalse(res['ok'])
        self.assertIn('cannot invoke', res['error'])

    def test_subagent_call_execution(self):
        ctx = self._setup_task()

        with patch('pi_tools.execute', return_value={'output': 'MOCK_OUTPUT', 'is_error': False}), \
             patch('mcp.approvals.request_approval', return_value=True):
            res = asyncio.run(manager.subagent_call_handler({
                'task_id': ctx['task_id'],
                'task_token': ctx['task_token'],
                'tool': 'bash',
                'arguments': {'command': 'echo test'},
            }, {}))
            self.assertTrue(res['ok'])
            self.assertEqual(res['result']['output'], 'MOCK_OUTPUT')

    def test_subagent_category_shortcuts(self):
        ctx = self._setup_task()

        # subagent.bash
        with patch('pi_tools.execute', return_value={'output': 'BASH_OK', 'is_error': False}), \
             patch('mcp.approvals.request_approval', return_value=True):
            res = asyncio.run(manager.subagent_bash_handler({
                'task_id': ctx['task_id'],
                'task_token': ctx['task_token'],
                'command': 'ls',
            }, {}))
            self.assertTrue(res['ok'])
            self.assertEqual(res['result']['output'], 'BASH_OK')

        # subagent.scratchpad
        with patch('tools.registry.run_tool', return_value={'ok': True, 'note_id': 'note123'}), \
             patch('mcp.approvals.request_approval', return_value=True):
            res = asyncio.run(manager.subagent_scratchpad_handler({
                'task_id': ctx['task_id'],
                'task_token': ctx['task_token'],
                'action': 'append',
                'arguments': {'title': 'Test Note', 'markdown': 'Hello'},
            }, {}))
            self.assertTrue(res['ok'])
            self.assertEqual(res['result']['note_id'], 'note123')

    def test_subagent_complete_and_status(self):
        ctx = self._setup_task()

        # Complete task
        res = asyncio.run(manager.subagent_complete_handler({
            'task_id': ctx['task_id'],
            'task_token': ctx['task_token'],
            'success': True,
            'result': 'Subagent task finished successfully',
        }, {}))
        self.assertTrue(res['ok'])
        self.assertEqual(res['state'], 'completed')
        self.assertEqual(res['notified_parent'], 'orchestrator_main')

        # Query status
        status_res = asyncio.run(manager.subagent_status_handler({
            'task_id': ctx['task_id'],
            'task_token': ctx['task_token'],
        }, {}))
        self.assertTrue(status_res['ok'])
        self.assertEqual(status_res['data']['state'], 'completed')

        # Query output
        out_res = asyncio.run(manager.subagent_output_handler({
            'task_id': ctx['task_id'],
            'task_token': ctx['task_token'],
        }, {}))
        self.assertTrue(out_res['ok'])
        self.assertEqual(out_res['output'], 'Subagent task finished successfully')

        # Cannot call tool on completed task
        with self.assertRaises(ValueError):
            asyncio.run(manager.subagent_call_handler({
                'task_id': ctx['task_id'],
                'task_token': ctx['task_token'],
                'tool': 'bash',
                'arguments': {'command': 'echo after_complete'},
            }, {}))


if __name__ == '__main__':
    unittest.main()
