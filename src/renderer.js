export class Renderer {
  constructor(svg, molecule) {
    this.svg = svg;
    this.molecule = molecule;
    this.bondLength = 48;
    this.fontSize = 13;
    this.fontFamily = 'Arial, sans-serif';
    // State passed in from editor for rendering overlays
    this.preview = null;      // { x1, y1, x2, y2, order } ghost bond being drawn
    this.hovered = null;      // { type: 'atom'|'bond', id }
    this.selected = new Set();
    this.theme = 'light';
  }

  setMolecule(mol) {
    this.molecule = mol;
  }

  colors() {
    const dark = this.theme === 'dark';
    return {
      bg: dark ? '#1a1a2e' : '#ffffff',
      bond: dark ? '#e0e0e0' : '#222222',
      bondHover: '#0066ff',
      bondSelected: '#0044cc',
      atomText: dark ? '#e0e0e0' : '#111111',
      atomBg: dark ? '#1a1a2e' : '#ffffff',
      preview: 'rgba(0,102,255,0.5)',
      grid: dark ? '#2a2a4a' : '#f0f0f0',
      C: dark ? '#e0e0e0' : '#222222',
      N: '#3355ff',
      O: '#cc2200',
      S: '#aa8800',
      P: '#bb4400',
      F: '#009955',
      Cl: '#009955',
      Br: '#882200',
      I: '#660077',
      H: dark ? '#aaaaaa' : '#666666',
    };
  }

  ns(tag) {
    return document.createElementNS('http://www.w3.org/2000/svg', tag);
  }

  clear() {
    while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);
  }

  render() {
    this.clear();
    const c = this.colors();

    // Background
    const bg = this.ns('rect');
    bg.setAttribute('x', 0); bg.setAttribute('y', 0);
    bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%');
    bg.setAttribute('fill', c.bg);
    this.svg.appendChild(bg);

    // Bonds layer
    const bondsGroup = this.ns('g');
    bondsGroup.setAttribute('id', 'bonds');
    this.svg.appendChild(bondsGroup);

    // Atoms layer
    const atomsGroup = this.ns('g');
    atomsGroup.setAttribute('id', 'atoms');
    this.svg.appendChild(atomsGroup);

    // Preview layer
    const previewGroup = this.ns('g');
    previewGroup.setAttribute('id', 'preview');
    this.svg.appendChild(previewGroup);

    for (const bond of this.molecule.bonds.values()) {
      this.renderBond(bond, bondsGroup, c);
    }

    for (const atom of this.molecule.atoms.values()) {
      this.renderAtom(atom, atomsGroup, c);
    }

    if (this.preview) {
      this.renderPreview(this.preview, previewGroup, c);
    }
  }

  // Compute how far to pull bond endpoints back from atom centers
  atomRadius(atom) {
    const bonds = this.molecule.getAtomBonds(atom.id);
    const showLabel = atom.element !== 'C' || bonds.length === 0;
    if (!showLabel) return 0;
    // Approximate text half-width
    const labelLen = this.atomLabel(atom).length;
    return 5 + labelLen * 3.8;
  }

  atomLabel(atom) {
    const bonds = this.molecule.getAtomBonds(atom.id);
    const showLabel = atom.element !== 'C' || bonds.length === 0;
    if (!showLabel) return null;

    let label = atom.element;
    const h = this.molecule.getImplicitH(atom.id);

    // Determine if H should be drawn to the left (when bonds mostly come from right)
    const rightward = bonds.filter(b => {
      const other = this.molecule.atoms.get(b.atom1Id === atom.id ? b.atom2Id : b.atom1Id);
      return other && other.x > atom.x;
    }).length;
    const leftward = bonds.length - rightward;
    const hLeft = leftward > rightward && rightward === 0;

    if (h > 0) {
      const hStr = 'H' + (h > 1 ? h.toString() : '');
      label = hLeft ? hStr + label : label + hStr;
    }

    if (atom.charge !== 0) {
      label += atom.charge > 0 ? '+' : '−';
    }

    return label;
  }

  renderBond(bond, group, c) {
    const a1 = this.molecule.atoms.get(bond.atom1Id);
    const a2 = this.molecule.atoms.get(bond.atom2Id);
    if (!a1 || !a2) return;

    const isHovered = this.hovered?.type === 'bond' && this.hovered?.id === bond.id;
    const isSelected = this.selected.has('bond:' + bond.id);
    const color = isSelected ? c.bondSelected : isHovered ? c.bondHover : c.bond;

    const dx = a2.x - a1.x;
    const dy = a2.y - a1.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / len, uy = dy / len;
    const px = -uy, py = ux; // perpendicular unit

    const r1 = this.atomRadius(a1);
    const r2 = this.atomRadius(a2);

    const x1 = a1.x + ux * r1;
    const y1 = a1.y + uy * r1;
    const x2 = a2.x - ux * r2;
    const y2 = a2.y - uy * r2;

    const sw = isHovered || isSelected ? 2.2 : 1.6;

    if (bond.stereo === 'up') {
      this.drawWedge(x1, y1, x2, y2, color, group);
    } else if (bond.stereo === 'down') {
      this.drawDash(x1, y1, x2, y2, color, group);
    } else if (bond.order === 1) {
      this.line(x1, y1, x2, y2, color, sw, group);
    } else if (bond.order === 2) {
      const gap = 2.8;
      this.line(x1 + px * gap, y1 + py * gap, x2 + px * gap, y2 + py * gap, color, sw, group);
      this.line(x1 - px * gap, y1 - py * gap, x2 - px * gap, y2 - py * gap, color, sw, group);
    } else if (bond.order === 3) {
      const gap = 3.5;
      this.line(x1, y1, x2, y2, color, sw, group);
      this.line(x1 + px * gap, y1 + py * gap, x2 + px * gap, y2 + py * gap, color, sw, group);
      this.line(x1 - px * gap, y1 - py * gap, x2 - px * gap, y2 - py * gap, color, sw, group);
    }
  }

  drawWedge(x1, y1, x2, y2, color, group) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const px = -dy / len * 3, py = dx / len * 3;
    const poly = this.ns('polygon');
    poly.setAttribute('points', `${x1},${y1} ${x2 + px},${y2 + py} ${x2 - px},${y2 - py}`);
    poly.setAttribute('fill', color);
    group.appendChild(poly);
  }

  drawDash(x1, y1, x2, y2, color, group) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = x1 + dx * t, cy = y1 + dy * t;
      const w = (t * 3 + 0.5);
      const px = -dy / len * w, py = dx / len * w;
      this.line(cx - px, cy - py, cx + px, cy + py, color, 1.2, group);
    }
  }

  renderAtom(atom, group, c) {
    const label = this.atomLabel(atom);
    const isHovered = this.hovered?.type === 'atom' && this.hovered?.id === atom.id;
    const isSelected = this.selected.has('atom:' + atom.id);

    if (isHovered || isSelected) {
      const circle = this.ns('circle');
      circle.setAttribute('cx', atom.x);
      circle.setAttribute('cy', atom.y);
      circle.setAttribute('r', 12);
      circle.setAttribute('fill', isSelected ? 'rgba(0,68,204,0.15)' : 'rgba(0,102,255,0.12)');
      circle.setAttribute('stroke', isSelected ? 'rgba(0,68,204,0.4)' : 'rgba(0,102,255,0.3)');
      circle.setAttribute('stroke-width', '1');
      group.appendChild(circle);
    }

    if (!label) return;

    const atomColor = c[atom.element] || c.atomText;

    // Measure rough text width
    const textWidth = label.length * 7.5 + 4;
    const textHeight = this.fontSize + 4;

    const bgRect = this.ns('rect');
    bgRect.setAttribute('x', atom.x - textWidth / 2);
    bgRect.setAttribute('y', atom.y - textHeight / 2);
    bgRect.setAttribute('width', textWidth);
    bgRect.setAttribute('height', textHeight);
    bgRect.setAttribute('fill', c.atomBg);
    group.appendChild(bgRect);

    const text = this.ns('text');
    text.setAttribute('x', atom.x);
    text.setAttribute('y', atom.y);
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    text.setAttribute('font-size', this.fontSize);
    text.setAttribute('font-family', this.fontFamily);
    text.setAttribute('font-weight', 'bold');
    text.setAttribute('fill', atomColor);
    text.setAttribute('pointer-events', 'none');

    // Render subscript numbers (H2, etc.)
    const parts = label.match(/([A-Z][a-z]?)(\d*)/g) || [label];
    if (parts.length === 1 && !/\d/.test(label)) {
      text.textContent = label;
    } else {
      // Use tspan for subscripts
      let xOffset = -textWidth / 2 + 4;
      for (const part of parts) {
        const match = part.match(/^([A-Za-zΗ−+]+)(\d*)$/);
        if (!match) continue;
        const [, sym, num] = match;
        const tspan = this.ns('tspan');
        tspan.textContent = sym;
        tspan.setAttribute('dy', '0');
        text.appendChild(tspan);
        if (num) {
          const sub = this.ns('tspan');
          sub.textContent = num;
          sub.setAttribute('dy', '3');
          sub.setAttribute('font-size', this.fontSize - 3);
          text.appendChild(sub);
          const restore = this.ns('tspan');
          restore.textContent = '';
          restore.setAttribute('dy', '-3');
          text.appendChild(restore);
        }
      }
    }
    group.appendChild(text);
  }

  renderPreview({ x1, y1, x2, y2, order }, group, c) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const px = -dy / len, py = dx / len;

    if (order === 1) {
      this.line(x1, y1, x2, y2, c.preview, 1.8, group);
    } else if (order === 2) {
      const gap = 2.8;
      this.line(x1 + px * gap, y1 + py * gap, x2 + px * gap, y2 + py * gap, c.preview, 1.8, group);
      this.line(x1 - px * gap, y1 - py * gap, x2 - px * gap, y2 - py * gap, c.preview, 1.8, group);
    } else if (order === 3) {
      const gap = 3.5;
      this.line(x1, y1, x2, y2, c.preview, 1.8, group);
      this.line(x1 + px * gap, y1 + py * gap, x2 + px * gap, y2 + py * gap, c.preview, 1.8, group);
      this.line(x1 - px * gap, y1 - py * gap, x2 - px * gap, y2 - py * gap, c.preview, 1.8, group);
    }

    // Endpoint dot
    const dot = this.ns('circle');
    dot.setAttribute('cx', x2); dot.setAttribute('cy', y2);
    dot.setAttribute('r', 4);
    dot.setAttribute('fill', c.preview);
    group.appendChild(dot);
  }

  line(x1, y1, x2, y2, color, sw, group) {
    const el = this.ns('line');
    el.setAttribute('x1', x1); el.setAttribute('y1', y1);
    el.setAttribute('x2', x2); el.setAttribute('y2', y2);
    el.setAttribute('stroke', color);
    el.setAttribute('stroke-width', sw);
    el.setAttribute('stroke-linecap', 'round');
    group.appendChild(el);
    return el;
  }
}
