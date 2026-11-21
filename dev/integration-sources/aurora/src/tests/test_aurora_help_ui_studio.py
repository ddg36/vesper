
"""aurora_help de UI Studio: contrato exacto + tutorial agentic sin arrancar Pi."""
import asyncio
import json
import sys
from unittest.mock import AsyncMock, patch

sys.path.insert(0, 'src')

from vigilia.router import _aurora_help  # noqa: E402


async def main():
    # El fast path de una tool Aurora nativa no debe necesitar catálogo Pi.
    with patch('pi_tools.catalog', new=AsyncMock(side_effect=AssertionError('no debe arrancar Pi'))):
        result = await _aurora_help({'tool': 'ui_studio'})
    assert result['ok'], result
    detail = json.loads(result['output'])
    assert detail['name'] == 'ui_studio'
    assert 'parameters' in detail and 'live' in detail['parameters']['properties']
    assert 'constructor' in detail['parameters']['properties']
    assert 'pizarron' in detail['parameters']['properties']
    assert detail['tutorial']['flow']
    assert detail['tutorial']['viewport_aliases']['mobile'] == '375px'
    assert detail['examples']['mobile_component_preview'][1]['action'] == 'preview'
    assert detail['parameters']['properties']['image']['default'] is False
    assert detail['examples']['constructor_with_image']['image'] is True
    assert detail['examples']['status_with_image']['action'] == 'status'
    assert detail['examples']['live_code_with_image']['live']['view'] == 'split'
    assert detail['examples']['pizarron_with_image']['image'] is True
    assert detail['examples']['edit_with_preview']['preview'] is True
    assert detail['examples']['write_with_preview']['preview'] is True
    assert detail['examples']['delete_artifact']['action'] == 'delete'
    assert 'delete' in detail['parameters']['properties']['action']['enum']
    assert 'ui_studio primero' in detail['tutorial']['mental_model']
    assert 'debug.eval' in detail['tutorial']['mental_model']
    assert any('fallback' in rule for rule in detail['tutorial']['rules'])

    for alias in ('uistudio', 'ui-studio', 'studio'):
        aliased = await _aurora_help({'tool': alias})
        assert aliased['ok'], (alias, aliased)
        assert json.loads(aliased['output'])['name'] == 'ui_studio'

asyncio.run(main())
print('AURORA_HELP_UI_STUDIO_OK')
