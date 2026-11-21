#!/usr/bin/env python3
"""PTY worker de Aurora para POSIX.

El modo actual usa JSON-lines por stdin/stdout (AURORA_PTY_STDIO=1), de modo
que el worker es hijo directo del servidor Aurora y muere cuando se cierra la
entrada del padre. Se conserva el protocolo input/resize/close/ping y los
eventos ready/output/exit/pong.
"""
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios
import time


def env_json(name, default='{}'):
    return json.loads(os.environ.get(name) or default)


def set_winsize(fd, rows, cols):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
    except OSError:
        pass


def emit(message):
    try:
        sys.stdout.write(json.dumps(message, ensure_ascii=False) + '\n')
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        pass


def main():
    spec = env_json('AURORA_PTY_SPEC')
    if not spec.get('id'):
        sys.exit('AURORA_PTY_SPEC.id required')

    session_id = spec['id']
    shell = spec.get('shell') or os.environ.get('SHELL') or 'bash'
    cols = spec.get('cols') if isinstance(spec.get('cols'), int) else 80
    rows = spec.get('rows') if isinstance(spec.get('rows'), int) else 24
    cwd = spec.get('cwd') or os.getcwd()
    created_at = spec.get('createdAt') or int(time.time() * 1000)

    pid, master_fd = pty.fork()
    if pid == 0:
        try:
            os.chdir(cwd)
        except OSError:
            pass
        env = dict(os.environ)
        env['TERM'] = 'xterm-256color'
        env['COLORTERM'] = 'truecolor'
        env['AURORA_TERMINAL_SESSION_ID'] = session_id
        try:
            os.execvpe(shell, [shell], env)
        except OSError:
            os._exit(1)

    current_cols, current_rows = cols, rows
    set_winsize(master_fd, current_rows, current_cols)
    output_buffer = b''
    input_buffer = b''
    closing = False

    def snapshot():
        return {
            'version': 2,
            'id': session_id,
            'workerPid': os.getpid(),
            'transport': 'stdio',
            'name': spec.get('name') or f'terminal-{session_id[:6]}',
            'mission': spec.get('mission') or '',
            'cwd': cwd,
            'cols': current_cols,
            'rows': current_rows,
            'createdAt': created_at,
        }

    def terminate_shell():
        nonlocal closing
        if closing:
            return
        closing = True
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass

    def shutdown(*_args):
        terminate_shell()
        try:
            os.close(master_fd)
        except OSError:
            pass
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)

    emit({'type': 'ready', 'session': snapshot(), 'output': ''})

    initial_command = spec.get('initialCommand') or spec.get('command')
    initial_sent = not initial_command
    started = time.monotonic()
    stdin_fd = sys.stdin.fileno()

    while True:
        if not initial_sent and time.monotonic() - started > 0.08:
            try:
                os.write(master_fd, (str(initial_command) + '\r').encode('utf-8'))
            except OSError:
                pass
            initial_sent = True

        try:
            ready, _, _ = select.select([master_fd, stdin_fd], [], [], 0.2)
        except (OSError, ValueError):
            terminate_shell()
            break

        if stdin_fd in ready:
            try:
                chunk = os.read(stdin_fd, 65536)
            except OSError:
                chunk = b''
            if not chunk:
                # El padre Aurora cerró el pipe o murió. El PTY no debe quedar
                # huérfano: SIGHUP inmediato al shell y salida del worker.
                terminate_shell()
                break
            input_buffer += chunk
            while b'\n' in input_buffer:
                line, input_buffer = input_buffer.split(b'\n', 1)
                line = line.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                mtype = msg.get('type')
                if mtype == 'input':
                    try:
                        os.write(master_fd, str(msg.get('data') or '').encode('utf-8'))
                    except OSError:
                        pass
                elif mtype == 'resize':
                    if isinstance(msg.get('cols'), int):
                        current_cols = msg['cols']
                    if isinstance(msg.get('rows'), int):
                        current_rows = msg['rows']
                    set_winsize(master_fd, current_rows, current_cols)
                elif mtype == 'close':
                    terminate_shell()
                elif mtype == 'ping':
                    emit({'type': 'pong', 'sessionId': session_id, 'at': int(time.time() * 1000)})

        if master_fd in ready:
            try:
                data = os.read(master_fd, 65536)
            except OSError:
                data = b''
            if not data:
                try:
                    _, status = os.waitpid(pid, os.WNOHANG)
                except ChildProcessError:
                    status = 0
                exit_code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else None
                signal_n = os.WTERMSIG(status) if os.WIFSIGNALED(status) else None
                emit({'type': 'exit', 'sessionId': session_id, 'exitCode': exit_code, 'signal': signal_n})
                return
            output_buffer = (output_buffer + data)[-120_000:]
            emit({'type': 'output', 'sessionId': session_id, 'data': data.decode('utf-8', 'replace')})

        if closing:
            # Dejamos un instante para que el master entregue EOF/exit. Si el
            # shell tarda, el worker termina igualmente; Aurora es el dueño.
            try:
                waited, status = os.waitpid(pid, os.WNOHANG)
            except ChildProcessError:
                waited, status = pid, 0
            if waited == pid:
                exit_code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else None
                signal_n = os.WTERMSIG(status) if os.WIFSIGNALED(status) else None
                emit({'type': 'exit', 'sessionId': session_id, 'exitCode': exit_code, 'signal': signal_n})
                return

    try:
        os.waitpid(pid, 0)
    except (ChildProcessError, OSError):
        pass


if __name__ == '__main__':
    main()
