"""Compatibilidad del contrato browser.click: ahora valida identidad del último read.

Ejecuta la suite real (sin stubs obsoletos de importación) que cubre cambio de
índice, cambio de URL, sustitución de nodo y botones de confirmación.
"""
import asyncio
from test_browser_action_identity import main

if __name__ == '__main__':
    asyncio.run(main())
    print('BROWSER_CLICK_BACKEND_OK')
