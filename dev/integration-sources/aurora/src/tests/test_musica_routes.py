"""Parser de Range del servidor de música (scrubbing del <audio>)."""
import sys
import pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from musica.routes import _parse_range  # noqa: E402


def test_parse_range():
    assert _parse_range('', 1000) is None
    assert _parse_range('bytes=0-99', 1000) == (0, 99)
    assert _parse_range('bytes=100-', 1000) == (100, 999)      # hasta el final
    assert _parse_range('bytes=-200', 1000) == (800, 999)      # sufijo
    assert _parse_range('bytes=0-5000', 1000) == (0, 999)      # clamp al tamaño
    assert _parse_range('bytes=2000-3000', 1000) is None       # fuera de rango
    assert _parse_range('bytes=500-400', 1000) is None         # invertido
    assert _parse_range('bytes=abc-def', 1000) is None         # basura
    # multi-range: solo el primero
    assert _parse_range('bytes=0-9,20-29', 100) == (0, 9)


def test_archivo_audio_valida_extension():
    import pathlib
    import tempfile

    from musica.routes import _archivo_audio
    from litestar.exceptions import HTTPException

    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        cancion = root / 'demo.mp3'
        cancion.write_bytes(b'ID3')

        resuelto = _archivo_audio(root, 'demo.mp3')
        assert resuelto == cancion.resolve()

        try:
            _archivo_audio(root, 'nota.txt')
            raise AssertionError('debió rechazar una extensión no musical')
        except HTTPException as exc:
            assert exc.status_code == 404


def test_archivo_audio_rechaza_fuera_de_raiz():
    import pathlib
    import tempfile

    from musica.routes import _archivo_audio
    from litestar.exceptions import HTTPException

    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        externo = root.parent / 'externo.mp3'
        externo.write_bytes(b'ID3')

        try:
            _archivo_audio(root, '../externo.mp3')
            raise AssertionError('debió rechazar una ruta fuera de la raíz')
        except HTTPException as exc:
            assert exc.status_code == 403


def test_resolver_carpeta_musica_rechaza_fuera_de_raiz():
    import pathlib
    import tempfile

    from musica.routes import _resolver_carpeta_musica
    from litestar.exceptions import HTTPException

    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        sub = root / 'sub'
        sub.mkdir()

        resuelta = _resolver_carpeta_musica(root, 'sub')
        assert resuelta == sub.resolve()

        try:
            _resolver_carpeta_musica(root, '../otra')
            raise AssertionError('debió rechazar una carpeta fuera de la raíz')
        except HTTPException as exc:
            assert exc.status_code == 403


def test_musica_action_mueve_y_copia_dentro_de_la_biblioteca():
    import asyncio
    import os
    import pathlib
    import tempfile

    from musica.routes import musica_action

    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        sub = root / 'sub'
        sub.mkdir()
        cancion = root / 'song.mp3'
        cancion.write_bytes(b'ID3')

        os.environ['AURORA_MUSIC_DIR'] = str(root)
        try:
            # Mover la canción a la subcarpeta.
            movido = asyncio.run(musica_action.fn({
                'action': 'move',
                'paths': ['song.mp3'],
                'destino': 'sub',
            }))
            assert movido['ok'] is True
            assert movido['movidos'] == 1
            assert not cancion.exists()
            assert (sub / 'song.mp3').exists()

            # Copiarla de vuelta a la raíz.
            copiado = asyncio.run(musica_action.fn({
                'action': 'copy',
                'paths': ['sub/song.mp3'],
                'destino': '',
            }))
            assert copiado['ok'] is True
            assert copiado['movidos'] == 1
            assert (root / 'song.mp3').exists()
            assert (sub / 'song.mp3').exists()
        finally:
            os.environ.pop('AURORA_MUSIC_DIR', None)


def test_musica_tags_batch_devuelve_resultado_por_ruta():
    import asyncio
    import os
    import pathlib
    import tempfile

    from musica.routes import musica_tags_batch

    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        cancion = root / 'song.mp3'
        cancion.write_bytes(b'')  # sin tags: _mutagen_tags devolverá {}

        os.environ['AURORA_MUSIC_DIR'] = str(root)
        try:
            resultado = asyncio.run(musica_tags_batch.fn({
                'rutas': ['song.mp3'],
            }))
            assert resultado['ok'] is True
            assert 'song.mp3' in resultado['rutas']
            assert resultado['rutas']['song.mp3'] == {}
        finally:
            os.environ.pop('AURORA_MUSIC_DIR', None)


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
            print(f'ok {name}')
    print('MUSICA_ROUTES_OK')
