// Every background scene, found by itself: `<id>/<Name>.tsx` exporting
// `<Name>({ mode })`. Scenes load on demand; only the chosen one is fetched.
const scenes = import.meta.glob<Record<string, any>>('./*/[A-Z]*.tsx');

export interface Background { id: string; label: string; load?: () => Promise<any> }

export const BACKGROUNDS: Background[] = [
  { id: 'none', label: 'None' },
  ...Object.entries(scenes).map(([path, load]) => {
    const [, id, file] = path.match(/^\.\/([^/]+)\/(\w+)\.tsx$/)!;
    return { id, label: file, load: () => load().then(module => module[file]) };
  }),
];
