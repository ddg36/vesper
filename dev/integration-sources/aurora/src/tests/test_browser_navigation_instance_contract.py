import sys
sys.path.insert(0, 'src')
from tools.registry import get_tool
import tools.builtin  # noqa: F401

for name in (
    'aurora.browser.navigate',
    'aurora.browser.back',
    'aurora.browser.forward',
    'aurora.browser.reload',
):
    tool = get_tool(name)
    assert tool is not None, name
    props = tool.input_schema['properties']
    assert 'tab_id' in props, name
    assert 'browser_instance_id' in props, name
    assert 'extension_session_id' in props, name

navigate = get_tool('aurora.browser.navigate')
assert 'url' in navigate.input_schema['properties']
assert set(navigate.input_schema['required']) == {'tab_id', 'url'}
print('AURORA_BROWSER_NAVIGATION_INSTANCE_CONTRACT_OK')
