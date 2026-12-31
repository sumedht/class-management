import type { ExamCandidate, ExamDetail } from '@kc/shared';

/** Opens a page of cut-out slips, one per student, and prints it. False: the pop-up was blocked. */
export function printSlips(exam: ExamDetail, list: ExamCandidate[]) {
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) return false;
  const d = w.document;
  d.title = `${exam.name} slips`;
  const css = d.createElement('style');
  css.textContent = `
    body { font: 13px system-ui, sans-serif; margin: 10mm; color: #111 }
    main { display: grid; grid-template-columns: 1fr 1fr }
    section { border: 1px dashed #999; padding: 10px 14px; break-inside: avoid }
    h2 { font-size: 13px; margin: 0 0 6px } b { font-size: 15px } p { margin: 3px 0 }
    .pin { font: 700 20px ui-monospace, monospace; letter-spacing: 3px }`;
  d.head.append(css);
  const main = d.createElement('main');
  // textContent everywhere: a name is never read as HTML.
  const line = (parent: HTMLElement, tag: string, text: string, cls = '') => {
    const el = d.createElement(tag);
    el.textContent = text;
    el.className = cls;
    parent.append(el);
  };
  for (const c of list) {
    const s = d.createElement('section');
    line(s, 'h2', `Kshirsagar Classes · ${exam.name}`);
    line(s, 'b', c.name);
    line(s, 'p', `Roll no: ${c.rollNo} · ${c.batchName}`);
    line(s, 'p', `PIN: ${c.pin}`, 'pin');
    line(s, 'p', `Open ${window.location.host}/exam`);
    main.append(s);
  }
  d.body.append(main);
  w.focus();
  w.print();
  return true;
}
