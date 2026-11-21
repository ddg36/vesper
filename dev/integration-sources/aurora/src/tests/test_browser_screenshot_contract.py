import sys
sys.path.insert(0, 'src')
from tools.registry import get_tool
import tools.builtin  # noqa: F401

tool = get_tool('aurora.browser.screenshot')
assert tool is not None
props = tool.input_schema['properties']
assert 'tab_id' in props
assert 'browser_instance_id' in props
assert 'extension_session_id' in props
print('AURORA_BROWSER_SCREENSHOT_INSTANCE_CONTRACT_OK')
