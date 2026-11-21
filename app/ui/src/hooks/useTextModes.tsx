import { createContext } from 'preact';
import { useContext, useState, useEffect } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

export type TextMode = 'normal' | 'bold' | 'terminal' | 'vesper' | 'custom';

interface TextModesState {
 mode: TextMode;
 customColor: string;
}

interface TextModesContextValue extends TextModesState {
 changeMode: (mode: TextMode) => void;
 changeColor: (color: string) => void;
}

const STORAGE_KEY = 'vesper_text_mode_settings';
const TextModesContext = createContext<TextModesContextValue | undefined>(undefined);

export function TextModesProvider({ children }: { children: ComponentChildren }) {
 const [state, setState] = useState<TextModesState>(() => {
 const saved = localStorage.getItem(STORAGE_KEY);
 if (saved) {
 try {
 return JSON.parse(saved);
 } catch {
 return { mode: 'normal', customColor: '#c2182a' };
 }
 }
 return { mode: 'normal', customColor: '#c2182a' };
 });

 useEffect(() => {
 localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
 
 const root = document.documentElement;
 root.setAttribute('data-text-mode', state.mode);
 
 if (state.mode === 'custom') {
 root.style.setProperty('--vesper-custom-text-color', state.customColor);
 } else {
 root.style.removeProperty('--vesper-custom-text-color');
 }
 }, [state]);

 const changeMode = (mode: TextMode) => setState(s => ({...s, mode }));
 const changeColor = (customColor: string) => setState(s => ({...s, customColor }));

 return (
 <TextModesContext.Provider value={{...state, changeMode, changeColor }}>
 {children}
 </TextModesContext.Provider>
 );
}

export function useTextModes() {
 const context = useContext(TextModesContext);
 if (context === undefined) {
 throw new Error('useTextModes must be used within a TextModesProvider');
 }
 return context;
}
