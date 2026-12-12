import controls from './ui.css';
import directory from '../machines/style.css';
import { text as cards } from '../apps/src/client/app-cards.module.css';

// Production and presentation fixtures must mount the exact same cascade.
// Loading app extensions must not change the styles of an already open panel.
export function mountStudioStyles() {
  const style = document.createElement('style');
  style.dataset.dshControlStudio = '';
  style.textContent = [controls, directory, cards].join('\n');
  document.head.append(style);
  return () => style.remove();
}
