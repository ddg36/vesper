// Estado real de Pi: running, thinking, ready, compilando, waiting_input, error
import { blocks, type Transcript } from './transcript';
import { toolConsole } from './toolConsole';

export type PiRealState = 'ready' | 'thinking' | 'running' | 'compiling' | 'waiting_input' | 'error';

export interface PiStatus {
  state: PiRealState;
  label: string;
  elapsedMs: number | null;
  activeTools: number;
  activeToolNames: string[];
  isCompiling: boolean;
  isThinking: boolean;
  isStreaming: boolean;
}

const BUILD_COMMAND_RE = /(cargo\s+(build|check|test)|npm\s+run\s+build|pnpm\s+.*build|yarn\s+.*build|bun\s+run\s+build|make\b|gradle\b|mvn\s+.*(compile|package)|tsc\b|vite\s+.*build|next\s+build|go\s+build|\bnpm\s+.*compile|webpack)/i;

function isBuildTool(name: string, args: any): boolean {
  const a = args && typeof args === 'object' ? args : {};
  const cmd = String(a.command ?? a.path ?? '').toLowerCase();
  if (name === 'bash' || name === 'vesper_bash') {
    return BUILD_COMMAND_RE.test(cmd);
  }
  try {
    const tc = toolConsole({ name, args, status: 'running', output: '' } as any);
    if (tc && tc.family === 'build') return true;
  } catch {}
  return /build|compile|check|test/.test(name.toLowerCase()) && !/read|grep|ls/.test(name.toLowerCase());
}

export function derivePiStatus(transcript: Transcript, dialogs: any[], piState: any): PiStatus {
  const busy = transcript.busy;
  // Summarizing the old context can take minutes: say so instead of "thinking".
  if (transcript.compacting) {
    return { state: 'running', label: 'compactando', elapsedMs: transcript.startedAt ? Date.now() - transcript.startedAt : null, activeTools: 0, activeToolNames: [], isCompiling: false, isThinking: false, isStreaming: false };
  }
  const activeRuns = Object.values(transcript.tools).filter(t => t.status === 'running');
  const activeTools = activeRuns.length;
  const activeToolNames = activeRuns.map(t => t.name.replace(/^vesper_/, ''));
  const isCompiling = activeRuns.some(r => isBuildTool(r.name, r.args));

  let elapsedMs: number | null = null;
  if (busy && transcript.startedAt) {
    elapsedMs = Date.now() - transcript.startedAt;
  }

  if (dialogs && dialogs.length > 0) {
    return {
      state: 'waiting_input',
      label: 'esperando input',
      elapsedMs,
      activeTools,
      activeToolNames,
      isCompiling,
      isThinking: false,
      isStreaming: false,
    };
  }

  if (!busy) {
    const last = [...transcript.messages].reverse().find(m => m.role === 'assistant');
    // A turn the person stopped is not a failure.
    if (last && last.errorMessage && last.stopReason !== 'aborted') {
      return {
        state: 'error',
        label: 'error',
        elapsedMs: null,
        activeTools: 0,
        activeToolNames: [],
        isCompiling: false,
        isThinking: false,
        isStreaming: false,
      };
    }
    return {
      state: 'ready',
      label: 'listo',
      elapsedMs: null,
      activeTools: 0,
      activeToolNames: [],
      isCompiling: false,
      isThinking: false,
      isStreaming: false,
    };
  }

  if (isCompiling) {
    return {
      state: 'compiling',
      label: 'compilando',
      elapsedMs,
      activeTools,
      activeToolNames,
      isCompiling: true,
      isThinking: false,
      isStreaming: activeTools > 0,
    };
  }

  if (activeTools > 0) {
    return {
      state: 'running',
      label: activeTools === 1 ? `ejecutando ${activeToolNames[0]}` : `ejecutando ${activeTools} herramientas`,
      elapsedMs,
      activeTools,
      activeToolNames,
      isCompiling: false,
      isThinking: false,
      isStreaming: true,
    };
  }

  const lastAssistant = [...transcript.messages].reverse().find(m => m.role === 'assistant' && !m.entryId);
  if (lastAssistant) {
    const bs = blocks(lastAssistant);
    if (bs.length > 0) {
      const lastBlock = bs[bs.length - 1];
      if (lastBlock.type === 'thinking') {
        return {
          state: 'thinking',
          label: 'pensando',
          elapsedMs,
          activeTools: 0,
          activeToolNames: [],
          isCompiling: false,
          isThinking: true,
          isStreaming: true,
        };
      }
    }
  }

  return {
    state: 'thinking',
    label: 'generando',
    elapsedMs,
    activeTools: 0,
    activeToolNames: [],
    isCompiling: false,
    isThinking: true,
    isStreaming: true,
  };
}

export function formatElapsed(ms: number | null): string {
  if (ms == null) return '';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h ${rm}m`;
}
