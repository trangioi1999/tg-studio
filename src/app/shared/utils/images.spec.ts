import { isImagePath } from './images';

describe('isImagePath', () => {
  it('knows images by extension, in any case', () => {
    for (const path of ['logo.png', 'a/b/Photo.JPG', 'x.jpeg', 'icon.svg', 'anim.gif', 'p.webp', 'favicon.ico']) {
      expect(isImagePath(path), path).toBe(true);
    }
  });

  it('leaves text, dotfiles and look-alike folders alone', () => {
    for (const path of ['main.ts', 'README', '.png', 'img.png/notes.txt', 'png', 'image.png.txt']) {
      expect(isImagePath(path), path).toBe(false);
    }
  });
});
