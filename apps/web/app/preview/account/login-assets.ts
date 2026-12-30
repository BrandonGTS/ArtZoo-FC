import { preload } from 'react-dom';

export const welcome = '/artzoo/preview/profile/welcome.webp';
export function prepareLogin() {
  preload(welcome, { as: 'image' });
}
