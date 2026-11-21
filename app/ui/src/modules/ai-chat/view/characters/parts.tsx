// Small pieces every characters view shares: a portrait, a long text field
// that saves itself, the tags of a card, the avatar crop.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Avatar, AvatarFallback, AvatarImage } from '/ui/components/basics/avatar/Avatar.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer } from '/ui/components/basics/layout/Layout.tsx';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { ImageCrop } from '/ui/components/basics/crop/ImageCrop.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { textTokens } from '../../scripts/chat/tank.ts';
import type { Tag } from '../../scripts/characters/filters.ts';
import { fileUrl, initials } from '../../scripts/characters/useLibrary.ts';

const SAVE_MS = 600;

export function Portrait({ name, avatar, size, shape = 'rounded' }: { name: string; avatar: string | null; size?: 'xs' | 'sm' | 'lg' | 'xl'; shape?: 'circle' | 'rounded' }) {
  return (
    <Avatar size={size} shape={shape}>
      {avatar && <AvatarImage src={fileUrl(avatar)} alt={name} />}
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

/** A value typed here first, saved after a pause (and when the field is left). */
export function useSaved<T>(value: T, save: (v: T) => unknown, ms = SAVE_MS) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef(false);
  useEffect(() => { if (!pending.current) setDraft(value); }, [value]);
  const flush = (v: T) => { clearTimeout(timer.current); pending.current = false; save(v); };
  const set = (v: T) => {
    setDraft(v);
    pending.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(v), ms);
  };
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => () => { if (pending.current) save(draftRef.current); clearTimeout(timer.current); }, []);
  return [draft, set, () => pending.current && flush(draftRef.current)] as const;
}

/** A long text of a card: label, help, the text, its cost in tokens. */
export function LongField({ label, help, value, onSave, rows = 6, placeholder }: {
  label: string; help?: string; value: string; onSave: (v: string) => unknown; rows?: number; placeholder?: string;
}) {
  const [draft, set, flush] = useSaved(value, onSave);
  return (
    <Field orientation="vertical">
      <Row gap={2} w="fill" minW={0}>
        <FieldLabel>{label}</FieldLabel>
        <Spacer />
        <TypographyMuted>{t('chars.tokens', { n: textTokens(draft) })}</TypographyMuted>
      </Row>
      <Textarea autoGrow maxRows={24} rows={rows} value={draft} placeholder={placeholder} aria-label={label}
        onInput={(e: Event) => set((e.currentTarget as HTMLTextAreaElement).value)} onBlur={flush} />
      {help && <FieldDescription>{help}</FieldDescription>}
    </Field>
  );
}

/** A short text field that saves itself. */
export function ShortField({ label, value, onSave, placeholder, type = 'text' }: { label: string; value: string; onSave: (v: string) => unknown; placeholder?: string; type?: string }) {
  const [draft, set, flush] = useSaved(value, onSave);
  return (
    <Field orientation="vertical">
      <FieldLabel>{label}</FieldLabel>
      <Input type={type} value={draft} placeholder={placeholder} aria-label={label} onInput={(e: Event) => set((e.currentTarget as HTMLInputElement).value)} onBlur={flush} />
    </Field>
  );
}

/** A card's tags: its chips (remove), and a field that adds one (a new name makes the tag). */
export function TagRow({ tags, own, onAdd, onRemove }: { tags: Tag[]; own: string[]; onAdd: (name: string) => unknown; onRemove: (id: string) => unknown }) {
  const [text, setText] = useState('');
  const [list] = useState(() => `vesper-tags-${Math.random().toString(36).slice(2, 8)}`);
  const add = () => {
    const name = text.trim();
    if (!name) return;
    setText('');
    onAdd(name);
  };
  return (
    <Row gap={1} wrap w="fill" minW={0}>
      {own.map(id => tags.find(x => x.id === id)).filter(Boolean).map(tag => (
        <Badge key={tag!.id} color={tag!.color || undefined} variant="secondary" onRemove={() => onRemove(tag!.id)} removeLabel={t('chars.tag_remove', { name: tag!.name })}>{tag!.name}</Badge>
      ))}
      <Input size="sm" variant="ghost" value={text} list={list} placeholder={t('chars.tag_add')} aria-label={t('chars.tag_add')}
        onInput={(e: Event) => setText((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} onBlur={add} />
      <datalist id={list}>{tags.filter(x => !own.includes(x.id)).map(x => <option key={x.id} value={x.name} />)}</datalist>
    </Row>
  );
}

/** A picture chosen from the computer, framed 2:3 before it is kept. */
export function CropDialog({ file, onDone, onClose }: { file: Blob | null; onDone: (png: Blob) => void; onClose: () => void }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <Dialog open={!!file && !!src} onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('chars.crop_title')}</DialogTitle></DialogHeader>
        {src && <ImageCrop src={src} aspect={2 / 3} outWidth={512} onCrop={onDone} onCancel={onClose} zoomLabel={t('chars.crop_zoom')} saveLabel={t('common.save')} cancelLabel={t('common.cancel')} />}
      </DialogContent>
    </Dialog>
  );
}

/** Words as chips: Enter or a comma adds one, × removes it (lorebook keys). */
export function ChipInput({ values, onChange, placeholder, label }: { values: string[]; onChange: (v: string[]) => unknown; placeholder?: string; label: string }) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const words = raw.split(',').map(w => w.trim()).filter(w => w && !values.includes(w));
    setText('');
    if (words.length) onChange([...values, ...words]);
  };
  return (
    <Row gap={1} wrap w="fill" minW={0}>
      {values.map(v => <Badge key={v} variant="secondary" onRemove={() => onChange(values.filter(x => x !== v))} removeLabel={t('chars.chip_remove', { name: v })}>{v}</Badge>)}
      <Input size="sm" variant="ghost" value={text} placeholder={placeholder} aria-label={label}
        onInput={(e: Event) => { const v = (e.currentTarget as HTMLInputElement).value; if (v.includes(',')) add(v); else setText(v); }}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === 'Enter') { e.preventDefault(); add(text); }
          else if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
        }} onBlur={() => add(text)} />
    </Row>
  );
}
