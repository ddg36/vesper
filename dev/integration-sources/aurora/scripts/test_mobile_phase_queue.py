"""Offline behavioral tests for the mobile phase queue; never sends ChatGPT prompts."""
from __future__ import annotations
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

SCRIPT=Path(__file__).with_name('mobile_phase_queue.py')
spec=importlib.util.spec_from_file_location('mobile_phase_queue',SCRIPT)
queue=importlib.util.module_from_spec(spec)
spec.loader.exec_module(queue)


class QueueTests(unittest.TestCase):
 def setUp(self):
  self.config=json.loads(queue.CONFIG.read_text(encoding='utf-8'))
  self.phase=self.config['phases'][0]
  self.state={'run_id':'test123','phase_index':0,'status':'waiting','history':[]}

 def test_six_ordered_distinct_phases(self):
  p=self.config['phases']
  self.assertEqual([x['id'] for x in p],list(range(6)))
  self.assertEqual(len({x['instruction'] for x in p}),6)

 def test_instruction_has_one_unique_request_id(self):
  prompts=[queue.phase_prompt(p,'abc') for p in self.config['phases']]
  for i,prompt in enumerate(prompts):
   self.assertIn(f'AURORA_PHASE_REQUEST:{i}:abc',prompt)
   self.assertIn(f'AURORA_PHASE_DONE:{i}:abc',prompt)
   self.assertIn(f'AURORA_PHASE_BLOCKED:{i}:abc',prompt)
   self.assertEqual(prompt.count('[AURORA_PHASE_REQUEST:'),1)

 def test_only_final_line_can_confirm_completion(self):
  self.assertEqual(queue.completed_marker(self.phase,self.state,'results\nAURORA_PHASE_DONE:0:test123'),'done')
  for answer in ('AURORA_PHASE_DONE:0:test123\nWork remains',
                 'AURORA_PHASE_DONE:1:test123',
                 'AURORA_PHASE_DONE:0:wrong',
                 'I will write AURORA_PHASE_DONE:0:test123 later'):
   self.assertIsNone(queue.completed_marker(self.phase,self.state,answer))

 def test_explicit_block_marker(self):
  self.assertEqual(queue.completed_marker(self.phase,self.state,'no tool\nAURORA_PHASE_BLOCKED:0:test123'),'blocked')

 def test_success_requires_local_verification(self):
  with patch.object(queue,'verify',return_value=(True,'passed')) as verifier, \
       patch.object(queue,'save'),patch.object(queue,'report'):
   queue.process_result(self.state,self.phase,'Done\nAURORA_PHASE_DONE:0:test123')
  verifier.assert_called_once()
  self.assertEqual(self.state['phase_index'],1)
  self.assertEqual(self.state['status'],'ready')
  self.assertEqual(len(self.state['history']),1)

 def test_failed_verification_blocks_transition(self):
  with patch.object(queue,'verify',return_value=(False,'tests failed')), \
       patch.object(queue,'save'),patch.object(queue,'report'):
   queue.process_result(self.state,self.phase,'Done\nAURORA_PHASE_DONE:0:test123')
  self.assertEqual(self.state['phase_index'],0)
  self.assertEqual(self.state['status'],'blocked')

 def test_missing_marker_blocks_before_tests(self):
  with patch.object(queue,'verify') as verifier,patch.object(queue,'save'),patch.object(queue,'report'):
   queue.process_result(self.state,self.phase,'It is done.')
  verifier.assert_not_called()
  self.assertEqual(self.state['status'],'blocked')

 def test_gate_never_runs_nonallowlisted_executables(self):
  with patch.object(queue.subprocess,'run') as process:
   ok,_=queue.verify({'id':0,'checks':[{'argv':['bash','-c','echo hi']} ]})
  self.assertFalse(ok)
  process.assert_not_called()

 def test_checks_mocked_pass_and_fail(self):
  class Process:
   returncode=0;stdout='pass';stderr=''
  with patch.object(queue.subprocess,'run',return_value=Process()) as process,patch.object(queue,'report'):
   ok,_=queue.verify({'id':0,'checks':[{'argv':['node','--version']} ]})
  self.assertTrue(ok)
  process.assert_called_once()
  Process.returncode=1
  with patch.object(queue.subprocess,'run',return_value=Process()),patch.object(queue,'report'):
   ok,_=queue.verify({'id':0,'checks':[{'argv':['node','--version']} ]})
  self.assertFalse(ok)

 def test_required_file_path_traversal_is_rejected(self):
  with patch.object(queue.subprocess,'run') as process:
   ok,_=queue.verify({'id':0,'required_files':['../../Windows/System32/secret.key'],
                       'checks':[{'argv':['node','--version']} ]})
  self.assertFalse(ok)
  process.assert_not_called()

 def test_android_license_gate_default_closed(self):
  self.assertTrue(self.config['phases'][4]['requires_user_approval'])


 def test_two_phase_cycle_sends_distinct_messages_once(self):
  import copy
  import itertools
  from unittest.mock import Mock
  config={'phases':[{'id':0,'name':'Zero','instruction':'Do zero'},
                    {'id':1,'name':'One','instruction':'Do one'}],
          'poll_seconds':0,'max_phase_seconds':3600}
  store={'value':{'run_id':'test','phase_index':0,'status':'ready','history':[]}}
  def saved(value):store['value']=copy.deepcopy(value)
  def loaded(path,default=None):return copy.deepcopy(store['value'])
  def browser(_):
   phase=store['value']['phase_index'];pending=store['value']['status']=='waiting'
   current=(f'answer{phase}' if pending else ('old' if phase==0 else f'answer{phase-1}'))
   return {'url':queue.CHAT_URL,'stop':False,'composerLength':0,'assistantId':current,
           'assistantText':f'completed\nAURORA_PHASE_DONE:{phase}:test' if pending else 'Previous result'}
  counter=itertools.count(1)
  sender=Mock(return_value={'ok':True,'via':'aurora'})
  with patch.object(queue,'acquire_lock',return_value=object()), \
       patch.object(queue,'load',side_effect=loaded),patch.object(queue,'save',side_effect=saved), \
       patch.object(queue,'peers',return_value=({'url':queue.CHAT_URL},{'url':'chrome-extension://hub'})), \
       patch.object(queue,'snapshot',side_effect=browser),patch.object(queue,'native_auto_enabled',return_value=False), \
       patch.object(queue,'send_via_aurora',sender),patch.object(queue,'rpc',return_value=383230058), \
       patch.object(queue,'verify',return_value=(True,'pass')), \
       patch.object(queue.time,'time',side_effect=lambda:next(counter)*9), \
       patch.object(queue.time,'sleep'),patch.object(queue,'report'):
   queue.supervise(config)
  self.assertEqual(store['value']['status'],'completed')
  self.assertEqual(store['value']['phase_index'],2)
  self.assertEqual(sender.call_count,2)
  self.assertIn('fase 0',sender.call_args_list[0].args[2])
  self.assertIn('fase 1',sender.call_args_list[1].args[2])
  self.assertNotEqual(sender.call_args_list[0].args[3],sender.call_args_list[1].args[3])


if __name__=='__main__':unittest.main()
