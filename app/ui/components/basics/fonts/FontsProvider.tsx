import { h } from 'preact';
import { TextModesProvider } from '../../../src/hooks/useTextModes';
import './fonts.css';

interface Props {
  children: any;
}

export const FontsProvider = ({ children }: Props) => {
  return (
    <TextModesProvider>
      {children}
    </TextModesProvider>
  );
};
