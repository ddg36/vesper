export function applyRescuedSteeringEdit(value, selection = {}, detail = {}) {
  const source = String(value ?? '');
  const length = source.length;
  let start = Math.max(0, Math.min(length, Number(selection.start) || 0));
  let end = Math.max(start, Math.min(length, Number(selection.end) || start));
  if (detail.key) {
    const key = String(detail.key);
    const cursor = key === 'ArrowLeft' ? Math.max(0, start - 1)
      : key === 'ArrowRight' ? Math.min(length, end + 1)
      : key === 'Home' ? 0 : key === 'End' ? length : start;
    return { value: source, start: cursor, end: cursor };
  }

  const inputType = String(detail.inputType || 'insertText');
  let replacement = String(detail.data ?? '');
  if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') replacement = '\n';
  if (inputType.startsWith('delete')) {
    replacement = '';
    if (start === end && inputType.includes('Backward') && start > 0) start--;
    else if (start === end && inputType.includes('Forward') && end < length) end++;
  }
  const next = source.slice(0, start) + replacement + source.slice(end);
  const cursor = start + replacement.length;
  return { value: next, start: cursor, end: cursor };
}
