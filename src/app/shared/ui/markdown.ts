import { Component, DestroyRef, ElementRef, afterRenderEffect, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Marked } from 'marked';
import { highlightCode } from '../utils/highlight';
import { nextReveal } from '../utils/reveal';
import { copyText } from '../utils/clipboard';
import { t } from '../../i18n/translate';

/**
 * An agent's message as rendered Markdown. Angular sanitizes the HTML bound to
 * `innerHTML` (no scripts, no handlers). Links never navigate the app's window:
 * a click copies the address instead. Each code block gets its own copy button.
 */
@Component({
  selector: 'tg-markdown',
  host: { class: 'md', '(click)': 'onClick($event)', '[class.revealing]': 'shown().length < text().length' },
  template: `<div [innerHTML]="html()"></div>`,
})
export class Markdown {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly text = input.required<string>();
  readonly animate = input(false);
  protected readonly shown = signal('');
  protected readonly html = computed(() => renderMarkdown(this.shown()));
  private frame: number | null = null;
  private lastFrameTime = 0;

  constructor() {
    effect(() => {
      const text = this.text();
      const animate = this.animate();
      const shown = untracked(this.shown);
      if (!text.startsWith(shown) || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        this.cancelFrame();
        this.shown.set(text);
      } else if (this.frame !== null || animate) {
        if (shown !== text && this.frame === null) {
          this.lastFrameTime = performance.now();
          this.frame = requestAnimationFrame(this.revealFrame);
        }
      } else {
        this.shown.set(text);
      }
    });
    inject(DestroyRef).onDestroy(() => this.cancelFrame());

    // The sanitizer drops buttons from bound HTML, so they are added to the DOM afterwards.
    afterRenderEffect(() => {
      this.html();
      for (const pre of Array.from(this.host.nativeElement.querySelectorAll('pre'))) {
        if (pre.querySelector('.copy-code')) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'copy-code';
        button.innerHTML = COPY_ICON;
        button.title = t('shell.copyCode');
        button.setAttribute('aria-label', t('shell.copyCode'));
        pre.prepend(button);
      }
    });
  }

  private readonly revealFrame = (now: number): void => {
    this.frame = null;
    const text = this.text();
    const next = nextReveal(this.shown().length, text, now - this.lastFrameTime);
    this.lastFrameTime = now;
    this.shown.set(text.slice(0, next));
    if (next < text.length) this.frame = requestAnimationFrame(this.revealFrame);
  };

  private cancelFrame(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  protected onClick(e: MouseEvent): void {
    const target = e.target as HTMLElement | null;
    const copy = target?.closest('.copy-code');
    if (copy) {
      const code = copy.parentElement?.querySelector('code')?.textContent ?? '';
      void copyText(code).then((ok) => ok && flash(copy as HTMLElement));
      return;
    }
    const link = target?.closest('a');
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute('href');
    if (href) void copyText(href);
  }
}

/**
 * Markdown with coloured code blocks (`hljs-*` spans survive Angular's sanitizer).
 * Agent output is untrusted (prompt injection): an image would load as soon as the
 * message shows and could carry data out in its URL, so images become links (a click
 * only copies them) and raw HTML is shown as text. The CSP in `tauri.conf.json` is the
 * second wall.
 */
const markdown = new Marked({
  async: false,
  gfm: true,
  breaks: true,
  renderer: {
    image({ href, text }) {
      return `<a href="${escapeHtml(href)}">${escapeHtml(text || href)}</a>`;
    },
    html({ text }) {
      return escapeHtml(text);
    },
    code({ text, lang }) {
      const { html, language } = highlightCode(text, lang);
      const name = lang?.trim().split(/\s+/)[0] || language?.toLowerCase();
      // The trailing newline, as marked writes it: the copy button copies the block with it.
      return `<pre><code class="hljs${name ? ` language-${name.replace(/[^\w+#-]/g, '')}` : ''}">${html}\n</code></pre>\n`;
    },
  },
});

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function renderMarkdown(text: string): string {
  try {
    return markdown.parse(text) as string;
  } catch {
    return escapeHtml(text);
  }
}

/** The text a reader sees, without Markdown marks. */
export function plainText(markdown: string): string {
  const doc = new DOMParser().parseFromString(renderMarkdown(markdown), 'text/html');
  doc.querySelectorAll('li').forEach((li) => li.prepend('• '));
  doc.querySelectorAll('p, li, pre, h1, h2, h3, h4, tr, blockquote').forEach((el) => el.append('\n'));
  return (doc.body.textContent ?? '').replace(/\n\s*\n+/g, '\n').trim();
}

const COPY_ICON = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
const DONE_ICON = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function flash(button: HTMLElement): void {
  button.innerHTML = DONE_ICON;
  button.title = t('common.copied');
  button.setAttribute('aria-label', t('common.copied'));
  button.classList.add('done');
  setTimeout(() => {
    button.innerHTML = COPY_ICON;
    button.title = t('shell.copyCode');
    button.setAttribute('aria-label', t('shell.copyCode'));
    button.classList.remove('done');
  }, 1500);
}
