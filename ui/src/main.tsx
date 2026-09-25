import { render } from 'preact';
import '/ui/vesper-globals/ui.css';
import './app.css';
import App from './App';

render(<App />, document.getElementById('app')!);
