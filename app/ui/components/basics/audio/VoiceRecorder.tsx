import { Button } from '../button/Button.tsx';
import { Icon } from '../icon/Icon.tsx';
import { Spinner } from '../spinner/Spinner.tsx';
import './voice-recorder.css';

/** Shared compact dictation bar. The waveform reflects microphone energy,
 *  while a gentle pulse indicates the recording clock without a timer. */
export function VoiceRecorder({
  phase, wave, onStop, onCancel, onSend, sendLabel, preparingLabel, listeningLabel, transcribingLabel, doneLabel, stopLabel, cancelLabel,
}: {
  phase: 'preparing' | 'listening' | 'transcribing' | 'done';
  wave: number[];
  onStop: () => void;
  onCancel: () => void;
  /** Stop and send after transcription; supplied by consumers with a send action. */
  onSend?: () => void;
  sendLabel?: string;
  preparingLabel: string;
  /** Compact current model caption beside the live waveform. */
  listeningLabel?: string;
  transcribingLabel: string;
  doneLabel: string;
  stopLabel: string;
  cancelLabel: string;
}) {
  const recording = phase === 'listening';
  return (
    <div className={`vesper-voice-recorder is-${phase}`} role="group"
      aria-label={recording ? stopLabel : phase === 'transcribing' ? transcribingLabel : preparingLabel}>
      <Button iconOnly type="button" variant="ghost" icon="close"
        className="vesper-voice-recorder-cancel" title={cancelLabel}
        aria-label={cancelLabel} onClick={onCancel} />
      {recording ? (
        <>
        {listeningLabel && <span className="vesper-voice-recorder-model" title={listeningLabel}>{listeningLabel}</span>}
        <div className="vesper-voice-recorder-wave" aria-hidden="true" data-recording="">
          {wave.map((level, index) => (
            <span key={index} className={level > 0.1 ? 'has-voice' : ''}
              style={{ height: `${Math.round(3 + level * 29)}px` }} />
          ))}
        </div>
        </>
      ) : (
        <div className="vesper-voice-recorder-message" role="status" aria-live="polite">
          {phase === 'done' ? <Icon name="check" size={17} /> : <Spinner size={16} />}
          <span>{phase === 'done' ? doneLabel :
            phase === 'transcribing' ? transcribingLabel : preparingLabel}</span>
        </div>
      )}
      {recording && <>
        <Button type="button" iconOnly variant="outline" icon="stop"
          className="vesper-voice-recorder-stop" title={stopLabel}
          aria-label={stopLabel} onClick={onStop} />
        {onSend && <Button type="button" iconOnly variant="primary" icon="send"
          className="vesper-voice-recorder-send" title={sendLabel}
          aria-label={sendLabel} onClick={onSend} />}
      </>}
    </div>
  );
}
