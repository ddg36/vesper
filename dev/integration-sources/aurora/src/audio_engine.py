
import asyncio
import json
import logging
import threading
import time
import os
from pathlib import Path
from typing import Dict, Any, Optional, List

import fluidsynth
import sounddevice as sd
import numpy as np

logger = logging.getLogger(__name__)

INSTRUMENT_PROGRAMS = {
    'piano': 0,
    'bass': 33,
    'pad': 89,
    'lead': 80,
    'pluck': 45,
    'violin': 40,
    'cello': 42,
    'strings': 48,
    'orchestra': 49,
    'organ': 19,
    'pipe_organ': 19,
    'flute': 73,
    'clarinet': 71,
    'trumpet': 56,
}

AVAILABLE_INSTRUMENTS = list(INSTRUMENT_PROGRAMS.keys())


class AudioEngine:

    def __init__(self, soundfont_path: Optional[str] = None):
        self.soundfont_path = soundfont_path or self._find_soundfont()
        self.fs = None
        self._running = False
        self._audio_thread = None
        self._instrument_programs = {}
        self._sample_rate = 44100
        self._buffer_size = 1024
        
        self.volume = 0.8
        self.muted = False
        self.bpm = 120
        self.current_notes = set()

        if self.soundfont_path and os.path.exists(self.soundfont_path):
            self._init_synth()
        else:
            logger.warning("No se encontró SoundFont. Los instrumentos no sonarán.")

    def _find_soundfont(self) -> Optional[str]:
        paths = [
            '/usr/share/sounds/sf2/FluidR3_GM.sf2',
            '/usr/share/sounds/sf2/GeneralUser_GS.sf2',
            '/usr/local/share/sounds/sf2/FluidR3_GM.sf2',
            '/System/Library/CoreServices/\
                Additions/music/General MIDI Sound Bank.mid',
            'C:/Program Files/Common Files/\
                Microsoft Shared/MIDI/General MIDI Sound Bank.mid',
            str(Path.home() / '.aurora' / 'soundfonts' / 'FluidR3_GM.sf2'),
            str(Path(__file__).parent / 'soundfonts' / 'FluidR3_GM.sf2'),
        ]
        project_root = Path(__file__).parent.parent
        sf2_files = list(project_root.glob('**/*.sf2'))
        paths.extend([str(p) for p in sf2_files])
        
        for path in paths:
            if os.path.exists(path):
                logger.info(f"SoundFont encontrado: {path}")
                return path
        
        logger.warning("No se encontró ningún SoundFont.")
        return None

    def _init_synth(self):
        try:
            self.fs = fluidsynth.Synth(channels=128, samplerate=44100)
            self.fs.start(driver='alsa' if os.name == 'posix' else 'dsound')
            self.fs.sfload(self.soundfont_path)
            self.fs.program_select(0, 0, 0, 0)
            self._running = True
            logger.info(f"Sintetizador inicializado con SoundFont: {self.soundfont_path}")
        except Exception as e:
            logger.error(f"Error al inicializar FluidSynth: {e}")
            self.fs = None
            self._running = False

    def set_instrument(self, channel: int, instrument: str):
        if not self.fs or not self._running:
            return
        program = INSTRUMENT_PROGRAMS.get(instrument, 0)
        self.fs.program_select(channel, 0, 0, program)
        self._instrument_programs[channel] = instrument
        logger.debug(f"Canal {channel} → {instrument} (program {program})")

    def note_on(self, channel: int, note: int, velocity: int = 80):
        if not self.fs or not self._running:
            return
        if self.muted:
            return
        note_key = f"{channel}:{note}"
        if note_key in self.current_notes:
            return
        self.fs.noteon(channel, note, velocity)
        self.current_notes.add(note_key)

    def note_off(self, channel: int, note: int):
        if not self.fs or not self._running:
            return
        note_key = f"{channel}:{note}"
        if note_key not in self.current_notes:
            return
        self.fs.noteoff(channel, note)
        self.current_notes.discard(note_key)

    def all_notes_off(self):
        for note_key in list(self.current_notes):
            channel, note = map(int, note_key.split(':'))
            self.fs.noteoff(channel, note)
        self.current_notes.clear()

    def set_volume(self, volume: float):
        self.volume = max(0.0, min(1.0, volume))
        if self.fs:
            self.fs.cc(0, 7, int(self.volume * 127))

    def set_bpm(self, bpm: int):
        self.bpm = bpm

    def toggle_mute(self):
        self.muted = not self.muted
        if self.muted:
            self.all_notes_off()
        return self.muted

    def play_pattern(self, pattern: List[Dict], channel: int = 0, instrument: str = 'piano'):
        self.set_instrument(channel, instrument)
        for event in pattern:
            if event.get('type') == 'note_on':
                self.note_on(channel, event.get('note', 60), event.get('velocity', 80))
            elif event.get('type') == 'note_off':
                self.note_off(channel, event.get('note', 60))
            delay = event.get('delta', 100) / 1000.0
            time.sleep(delay)

    def get_instruments(self):
        return AVAILABLE_INSTRUMENTS

    def get_status(self):
        return {
            'running': self._running,
            'soundfont': self.soundfont_path,
            'volume': self.volume,
            'muted': self.muted,
            'bpm': self.bpm,
            'active_notes': len(self.current_notes),
            'instruments': self._instrument_programs,
            'available_instruments': AVAILABLE_INSTRUMENTS,
        }

    def shutdown(self):
        self.all_notes_off()
        if self.fs:
            try:
                self.fs.delete()
            except:
                pass
            self.fs = None
        self._running = False
        logger.info("Motor de audio apagado.")



class AudioEngineServer:

    def __init__(self, engine: AudioEngine):
        self.engine = engine
        self.clients = set()

    async def handle_client(self, websocket):
        self.clients.add(websocket)
        try:
            async for message in websocket:
                try:
                    data = json.loads(message)
                    await self._handle_command(data)
                except json.JSONDecodeError:
                    logger.error(f"Mensaje JSON inválido: {message}")
        except Exception as e:
            logger.error(f"Error en WebSocket: {e}")
        finally:
            self.clients.remove(websocket)

    async def _handle_command(self, data: Dict[str, Any]):
        command = data.get('command')
        args = data.get('args', {})

        if command == 'note_on':
            self.engine.note_on(
                args.get('channel', 0),
                args.get('note', 60),
                args.get('velocity', 80)
            )
        elif command == 'note_off':
            self.engine.note_off(
                args.get('channel', 0),
                args.get('note', 60)
            )
        elif command == 'set_instrument':
            self.engine.set_instrument(
                args.get('channel', 0),
                args.get('instrument', 'piano')
            )
        elif command == 'set_volume':
            self.engine.set_volume(args.get('volume', 0.8))
        elif command == 'toggle_mute':
            self.engine.toggle_mute()
        elif command == 'all_notes_off':
            self.engine.all_notes_off()
        elif command == 'get_status':
            status = self.engine.get_status()
            await self._send_to_all({'type': 'status', 'data': status})
        elif command == 'play_pattern':
            await self._play_pattern(args)
        else:
            logger.warning(f"Comando desconocido: {command}")

    async def _play_pattern(self, args):
        pattern = args.get('pattern', [])
        channel = args.get('channel', 0)
        instrument = args.get('instrument', 'piano')

        def run_pattern():
            self.engine.set_instrument(channel, instrument)
            for event in pattern:
                if event.get('type') == 'note_on':
                    self.engine.note_on(channel, event.get('note', 60), event.get('velocity', 80))
                elif event.get('type') == 'note_off':
                    self.engine.note_off(channel, event.get('note', 60))
                delay = event.get('delta', 100) / 1000.0
                time.sleep(delay)
            self.engine.all_notes_off()

        threading.Thread(target=run_pattern, daemon=True).start()

    async def _send_to_all(self, message):
        if not self.clients:
            return
        msg = json.dumps(message)
        for client in self.clients:
            try:
                await client.send(msg)
            except:
                pass

    def get_available_instruments(self):
        return AVAILABLE_INSTRUMENTS



def create_audio_engine(soundfont_path: Optional[str] = None):
    return AudioEngine(soundfont_path)
