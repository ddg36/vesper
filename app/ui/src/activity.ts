import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

/** False inside a tab that stays mounted but hidden: nothing there should poll or tick. */
export const TabActive = createContext(true);

export const useActive = () => useContext(TabActive);
