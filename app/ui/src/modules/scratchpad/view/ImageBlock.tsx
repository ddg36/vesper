// An image block: pick a file until it has one, then the image and its caption
// (the block's text). Pasting an image into any block also makes one.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { errorText, t } from '../../../i18n';
import { fileUrl } from '../scripts/notes';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';

export function ImageBlock({ fileId, caption, fieldId, onCaption, onFile, upload }: {
 fileId?: string; caption: string; fieldId: string;
 onCaption: (text: string) => void; onFile: (fileId: string) => void; upload: (file: Blob) => Promise<string>;
}) {
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState<string | null>(null);
 if (!fileId) {
 return (
 <Row>
 <Input type="file" accept={IMAGE_TYPES} aria-label={t('scratchpad.choose_image')} disabled={busy} onChange={async (e: any) => {
 const file = e.currentTarget.files?.[0];
 if (!file) return;
 setBusy(true);
 setError(null);
 await upload(file).then(onFile, (err: any) => setError(err.code?? String(err)));
 setBusy(false);
 }} />
 {busy && <Spinner size={14} />}
 {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
 </Row>
 );
 }
 return (
 <Stack gap={1}>
 <SimpleImage src={fileUrl(fileId)} alt={caption} title={t('scratchpad.zoom')} radius="lg" expandable style={{ maxWidth: '100%' }}
 onSave={(url: string) => fetch(url).then(r => r.blob()).then(upload).then(onFile, (err: any) => setError(err.code ?? String(err)))} />
 <Textarea variant="caption" id={fieldId} rows={1} value={caption} placeholder={t('scratchpad.caption')} onInput={(e: any) => onCaption(e.currentTarget.value)} />
 </Stack>
 );
}
