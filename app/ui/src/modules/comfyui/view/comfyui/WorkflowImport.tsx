// Compact Atelier importer. Rust discovers and applies graph bindings.
import { h } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { api } from '../../../../api';
import { t } from '../../../../i18n';
import {
  inspectWorkflowJson,
  type ImportedWorkflowSelection,
  type WorkflowInspection,
} from '../../scripts/workflow-import.ts';

const MAX_JSON_BYTES = 10 * 1024 * 1024;

export function WorkflowImport({ selected, hasVesperLoras, onImported }: {
  selected: ImportedWorkflowSelection | null;
  hasVesperLoras: boolean;
  onImported: (selection: ImportedWorkflowSelection | null) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  const [hovered, setHovered] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const browse = () => picker.current?.click();

  const importFile = async (file?: File) => {
    if (!file) return;
    const current = ++version.current;
    setLoading(true);
    setError('');
    try {
      if (!/\.json$/i.test(file.name)) throw new Error(t('comfyui.workflows.error_extension'));
      if (file.size > MAX_JSON_BYTES) throw new Error(t('comfyui.workflows.error_size'));
      const workflow: unknown = JSON.parse(await file.text());
      if (!inspectWorkflowJson(workflow)) throw new Error(t('comfyui.workflows.error_structure'));
      const inspection = await api<WorkflowInspection>('/comfyui/atelier/workflow/inspect', { workflow }, 'POST');
      if (!inspection || typeof inspection.format !== 'string') {
        throw new Error(t('comfyui.workflows.backend_update_needed'));
      }
      if (inspection.format === 'invalid') throw new Error(t('comfyui.workflows.error_structure'));
      if (current === version.current) onImported({ name: file.name, workflow, inspection });
    } catch (caught) {
      if (current === version.current) setError(caught instanceof SyntaxError
        ? t('comfyui.workflows.error_json')
        : caught instanceof Error && /http\.404|HTTP 404/.test(caught.message)
          ? t('comfyui.workflows.backend_update_needed')
          : caught instanceof Error ? caught.message : t('comfyui.workflows.error_json'));
    } finally {
      if (current === version.current) setLoading(false);
    }
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setHovered(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length === 1) void importFile(files[0]);
    else setError(t('comfyui.workflows.error_one'));
  };
  const remove = (event: MouseEvent) => {
    event.stopPropagation();
    version.current++;
    onImported(null);
    setError('');
    setLoading(false);
  };

  return <div className="vesper-atelier-workflow-import">
    <input ref={picker} type="file" accept=".json,application/json"
      className="vesper-atelier-workflow-input" tabIndex={-1}
      aria-label={t('comfyui.workflows.browse')}
      onChange={(event: Event) => {
        const element = event.currentTarget as HTMLInputElement;
        const file = element.files?.[0];
        element.value = '';
        void importFile(file);
      }} />
    <div role="button" tabIndex={0}
      className={'vesper-atelier-workflow-drop' + (hovered ? ' is-over' : '')}
      aria-label={selected ? t('comfyui.workflows.browse') : t('comfyui.workflows.drop')}
      title={selected ? t('comfyui.workflows.browse') : t('comfyui.workflows.formats')}
      onClick={browse}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          browse();
        }
      }}
      onDragEnter={(event: DragEvent) => {
        if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); setHovered(true); }
      }}
      onDragOver={(event: DragEvent) => {
        if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); setHovered(true); }
      }}
      onDragLeave={(event: DragEvent) => {
        if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setHovered(false);
      }}
      onDrop={drop}>
      <span className="vesper-atelier-workflow-icon"><Icon name="workflow" size={18}/></span>
      <span className="vesper-atelier-workflow-copy">
        <strong title={selected?.name}>
          {loading ? t('comfyui.workflows.reading') : selected?.name || t('comfyui.workflows.drop')}
        </strong>
        <small>{selected
          ? t('comfyui.workflows.format_' + selected.inspection.format) + ' · ' + selected.inspection.node_count + ' ' + t('comfyui.workflows.nodes').toLowerCase()
          : t('comfyui.workflows.formats')}</small>
      </span>
      {selected
        ? <Button iconOnly size="xs" variant="ghost" icon="close" onClick={remove}
            aria-label={t('comfyui.workflows.remove')} title={t('comfyui.workflows.remove')}/>
        : <Icon name="upload" size={16}/>}
    </div>
    {error && <div className="vesper-atelier-workflow-error" role="alert">
      <Icon name="warning" size={14}/>{error}
    </div>}
    {selected && <div className="vesper-atelier-workflow-bindings">
      <span>{t('comfyui.workflows.bound_positive')}: {selected.inspection.positive ? t('comfyui.workflows.mapped') : t('comfyui.workflows.unmapped')}</span>
      <span>{t('comfyui.workflows.bound_negative')}: {selected.inspection.negative ? t('comfyui.workflows.mapped') : t('comfyui.workflows.unavailable')}</span>
      <span>{t('comfyui.workflows.bound_model')}: {selected.inspection.model ? t('comfyui.workflows.mapped') : t('comfyui.workflows.unavailable')}</span>
      {!selected.inspection.can_generate && <span className="vesper-atelier-workflow-warning">{t('comfyui.workflows.binding_blocked')}</span>}
      {selected.inspection.format === 'visual' && <span className="vesper-atelier-workflow-warning">{t('comfyui.workflows.api_required')}</span>}
      {hasVesperLoras && <span className="vesper-atelier-workflow-warning">{t('comfyui.workflows.lora_not_bound')}</span>}
    </div>}
  </div>;
}
