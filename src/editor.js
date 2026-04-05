import { Molecule } from './molecule.js';
import { Renderer } from './renderer.js';

const BOND_LENGTH = 48;
const ATOM_HIT_RADIUS = 12;
const BOND_HIT_THRESHOLD = 8;
const SNAP_DEG = 30;

// --- Geometry helpers ---

function dist(x1, y1, x2, y2) {
  return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
}

function snapAngle(fromX, fromY, toX, toY) {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const snapRad = (SNAP_DEG * Math.PI) / 180;
  return Math.round(angle / snapRad) * snapRad;
}

function snappedEndpoint(fromX, fromY, toX, toY, length = BOND_LENGTH) {
  const a = snapAngle(fromX, fromY, toX, toY);
  return { x: fromX + Math.cos(a) * length, y: fromY + Math.sin(a) * length };
}

function defaultNextAngle(mol, atomId) {
  // Pick the best angle for the next bond from this atom
  const bonds = mol.getAtomBonds(atomId);
  const atom = mol.atoms.get(atomId);
  if (bonds.length === 0) return 0; // 0° = right

  const existingAngles = bonds.map(b => {
    const other = mol.atoms.get(b.atom1Id === atomId ? b.atom2Id : b.atom1Id);
    return Math.atan2(other.y - atom.y, other.x - atom.x);
  });

  // Try candidate angles at 30° increments and pick the one farthest from all existing
  const snapRad = (SNAP_DEG * Math.PI) / 180;
  let bestAngle = 0, bestScore = -Infinity;
  for (let i = 0; i < 12; i++) {
    const candidate = i * snapRad;
    const minDist = Math.min(...existingAngles.map(a => {
      let d = Math.abs(candidate - a);
      if (d > Math.PI) d = 2 * Math.PI - d;
      return d;
    }));
    if (minDist > bestScore) { bestScore = minDist; bestAngle = candidate; }
  }
  return bestAngle;
}

function hitAtom(mol, x, y) {
  let best = null, bestDist = ATOM_HIT_RADIUS;
  for (const atom of mol.atoms.values()) {
    const d = dist(atom.x, atom.y, x, y);
    if (d < bestDist) { bestDist = d; best = atom; }
  }
  return best;
}

function hitBond(mol, x, y) {
  for (const bond of mol.bonds.values()) {
    const a1 = mol.atoms.get(bond.atom1Id);
    const a2 = mol.atoms.get(bond.atom2Id);
    if (!a1 || !a2) continue;
    if (ptToSegDist(x, y, a1.x, a1.y, a2.x, a2.y) < BOND_HIT_THRESHOLD) return bond;
  }
  return null;
}

function ptToSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(px, py, x1, y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return dist(px, py, x1 + t * dx, y1 + t * dy);
}

function ringPositions(cx, cy, n, bondLen, startAngle = -Math.PI / 2) {
  const r = bondLen / (2 * Math.sin(Math.PI / n));
  return Array.from({ length: n }, (_, i) => {
    const a = startAngle + (2 * Math.PI * i) / n;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

// --- Editor ---

export class Editor {
  constructor(svg) {
    this.svg = svg;
    this.molecule = new Molecule();
    this.renderer = new Renderer(svg, this.molecule);
    this.history = [];
    this.historyIndex = -1;

    this.tool = 'draw';       // 'draw' | 'select' | 'erase' | 'ring'
    this.element = 'C';
    this.bondOrder = 1;
    this.bondStereo = 'none';
    this.ringSize = 6;
    this.aromaticRing = false;

    // Interaction state
    this._dragFrom = null;    // atom being dragged from (draw mode)
    this._selectStart = null; // rubber-band start
    this._moveStart = null;   // { atom, ox, oy } for move
    this._moving = false;
    this._svg_rect = null;

    this._saveHistory();
    this._bind();
  }

  // --- History ---

  _saveHistory() {
    const s = this.molecule.serialize();
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push(s);
    this.historyIndex++;
  }

  undo() {
    if (this.historyIndex <= 0) return;
    this.historyIndex--;
    this.molecule = Molecule.deserialize(this.history[this.historyIndex]);
    this.renderer.setMolecule(this.molecule);
    this.renderer.selected.clear();
    this.render();
  }

  redo() {
    if (this.historyIndex >= this.history.length - 1) return;
    this.historyIndex++;
    this.molecule = Molecule.deserialize(this.history[this.historyIndex]);
    this.renderer.setMolecule(this.molecule);
    this.renderer.selected.clear();
    this.render();
  }

  clear() {
    this.molecule = new Molecule();
    this.renderer.setMolecule(this.molecule);
    this.renderer.selected.clear();
    this.renderer.preview = null;
    this._saveHistory();
    this.render();
  }

  // --- Coordinate conversion ---

  svgCoords(e) {
    const rect = this.svg.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  // --- Event binding ---

  _bind() {
    this.svg.addEventListener('mousedown', e => this._onMouseDown(e));
    this.svg.addEventListener('mousemove', e => this._onMouseMove(e));
    this.svg.addEventListener('mouseup', e => this._onMouseUp(e));
    this.svg.addEventListener('mouseleave', () => this._onMouseLeave());
    this.svg.addEventListener('dblclick', e => this._onDblClick(e));
    this.svg.addEventListener('contextmenu', e => { e.preventDefault(); this._onRightClick(e); });
    window.addEventListener('keydown', e => this._onKey(e));
  }

  render() {
    this.renderer.render();
  }

  // --- Mouse handlers ---

  _onMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const { x, y } = this.svgCoords(e);
    const atomHit = hitAtom(this.molecule, x, y);
    const bondHit = !atomHit ? hitBond(this.molecule, x, y) : null;

    if (this.tool === 'draw') {
      this._drawMouseDown(x, y, atomHit, bondHit, e);
    } else if (this.tool === 'select') {
      this._selectMouseDown(x, y, atomHit, bondHit, e);
    } else if (this.tool === 'erase') {
      this._eraseAt(x, y, atomHit, bondHit);
    } else if (this.tool === 'ring') {
      this._placeRing(x, y, atomHit, bondHit);
    }
  }

  _onMouseMove(e) {
    const { x, y } = this.svgCoords(e);
    const atomHit = hitAtom(this.molecule, x, y);
    const bondHit = !atomHit ? hitBond(this.molecule, x, y) : null;

    // Update hover
    if (atomHit) {
      this.renderer.hovered = { type: 'atom', id: atomHit.id };
    } else if (bondHit) {
      this.renderer.hovered = { type: 'bond', id: bondHit.id };
    } else {
      this.renderer.hovered = null;
    }

    if (this.tool === 'draw') {
      this._drawMouseMove(x, y, atomHit);
    } else if (this.tool === 'select') {
      this._selectMouseMove(x, y, atomHit);
    } else if (this.tool === 'erase') {
      this.render();
    } else {
      this.render();
    }
  }

  _onMouseUp(e) {
    if (e.button !== 0) return;
    const { x, y } = this.svgCoords(e);
    const atomHit = hitAtom(this.molecule, x, y);

    if (this.tool === 'draw') {
      this._drawMouseUp(x, y, atomHit);
    } else if (this.tool === 'select') {
      this._selectMouseUp(x, y, atomHit);
    }
  }

  _onMouseLeave() {
    this.renderer.preview = null;
    this._dragFrom = null;
    this._selectStart = null;
    this._moving = false;
    this._moveStart = null;
    this.renderer.hovered = null;
    this.render();
  }

  _onDblClick(e) {
    const { x, y } = this.svgCoords(e);
    // Double-click bond → cycle bond order
    const bondHit = hitBond(this.molecule, x, y);
    if (bondHit) {
      bondHit.order = bondHit.order >= 3 ? 1 : bondHit.order + 1;
      this._saveHistory();
      this.render();
    }
  }

  _onRightClick(e) {
    const { x, y } = this.svgCoords(e);
    const atomHit = hitAtom(this.molecule, x, y);
    const bondHit = !atomHit ? hitBond(this.molecule, x, y) : null;
    if (atomHit) {
      this.molecule.removeAtom(atomHit.id);
      this._saveHistory();
      this.render();
    } else if (bondHit) {
      this.molecule.removeBond(bondHit.id);
      this._saveHistory();
      this.render();
    }
  }

  _onKey(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo(); else this.undo();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); this.redo(); }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      for (const key of this.renderer.selected) {
        const [type, id] = key.split(':');
        if (type === 'atom') this.molecule.removeAtom(Number(id));
        else if (type === 'bond') this.molecule.removeBond(Number(id));
      }
      this.renderer.selected.clear();
      this._saveHistory();
      this.render();
    }
    // Quick element shortcuts
    const elementKeys = { c: 'C', n: 'N', o: 'O', s: 'S', p: 'P', h: 'H', f: 'F' };
    if (!e.ctrlKey && !e.metaKey && elementKeys[e.key]) {
      this.element = elementKeys[e.key];
      this.dispatchElementChange(this.element);
    }
  }

  dispatchElementChange(el) {
    this.svg.dispatchEvent(new CustomEvent('elementchange', { detail: el, bubbles: true }));
  }

  // --- Draw tool ---

  _drawMouseDown(x, y, atomHit, bondHit, e) {
    if (atomHit) {
      // Start dragging from this atom
      this._dragFrom = atomHit;
    } else if (bondHit) {
      // Cycle bond order on click
      bondHit.order = bondHit.order >= 3 ? 1 : bondHit.order + 1;
      this._saveHistory();
      this.render();
    } else {
      // Place new atom
      const atom = this.molecule.addAtom(x, y, this.element);
      this._dragFrom = atom;
      this._saveHistory();
      this.render();
    }
  }

  _drawMouseMove(x, y, atomHit) {
    if (!this._dragFrom) { this.render(); return; }

    let endX, endY;
    if (atomHit && atomHit.id !== this._dragFrom.id) {
      endX = atomHit.x; endY = atomHit.y;
    } else {
      const snapped = snappedEndpoint(this._dragFrom.x, this._dragFrom.y, x, y);
      endX = snapped.x; endY = snapped.y;
    }

    this.renderer.preview = {
      x1: this._dragFrom.x, y1: this._dragFrom.y,
      x2: endX, y2: endY,
      order: this.bondOrder,
    };
    this.render();
  }

  _drawMouseUp(x, y, atomHit) {
    if (!this._dragFrom) return;

    const from = this._dragFrom;
    this._dragFrom = null;
    this.renderer.preview = null;

    const d = dist(from.x, from.y, x, y);
    if (d < 6) {
      // Tiny drag = change element if atom already placed, else ignore
      if (from.element !== this.element) {
        from.element = this.element;
        this._saveHistory();
      }
      this.render();
      return;
    }

    let newBond;
    if (atomHit && atomHit.id !== from.id) {
      newBond = this.molecule.addBond(from.id, atomHit.id, this.bondOrder);
    } else {
      const snapped = snappedEndpoint(from.x, from.y, x, y);
      const nearAtom = hitAtom(this.molecule, snapped.x, snapped.y);
      if (nearAtom && nearAtom.id !== from.id) {
        newBond = this.molecule.addBond(from.id, nearAtom.id, this.bondOrder);
      } else {
        const newAtom = this.molecule.addAtom(snapped.x, snapped.y, this.element);
        newBond = this.molecule.addBond(from.id, newAtom.id, this.bondOrder);
      }
    }
    if (newBond && this.bondStereo !== 'none') newBond.stereo = this.bondStereo;

    this._saveHistory();
    this.render();
  }

  // --- Select tool ---

  _selectMouseDown(x, y, atomHit, bondHit, e) {
    if (!e.shiftKey) this.renderer.selected.clear();

    if (atomHit) {
      this.renderer.selected.add('atom:' + atomHit.id);
      this._moveStart = { x, y, atoms: this._snapshotPositions() };
      this._moving = true;
    } else if (bondHit) {
      this.renderer.selected.add('bond:' + bondHit.id);
      this.render();
    } else {
      this._selectStart = { x, y };
    }
    this.render();
  }

  _snapshotPositions() {
    const snap = {};
    for (const [id, atom] of this.molecule.atoms) snap[id] = { x: atom.x, y: atom.y };
    return snap;
  }

  _selectMouseMove(x, y, atomHit) {
    if (this._moving && this._moveStart) {
      const dx = x - this._moveStart.x;
      const dy = y - this._moveStart.y;
      for (const key of this.renderer.selected) {
        const [type, id] = key.split(':');
        if (type === 'atom') {
          const atom = this.molecule.atoms.get(Number(id));
          if (atom) {
            const orig = this._moveStart.atoms[Number(id)];
            atom.x = orig.x + dx;
            atom.y = orig.y + dy;
          }
        }
      }
      this.render();
      return;
    }

    if (this._selectStart) {
      // Draw rubber band selection (just re-render with updated selection)
      const minX = Math.min(this._selectStart.x, x);
      const maxX = Math.max(this._selectStart.x, x);
      const minY = Math.min(this._selectStart.y, y);
      const maxY = Math.max(this._selectStart.y, y);
      this.renderer.selected.clear();
      for (const atom of this.molecule.atoms.values()) {
        if (atom.x >= minX && atom.x <= maxX && atom.y >= minY && atom.y <= maxY) {
          this.renderer.selected.add('atom:' + atom.id);
        }
      }
      this._renderWithRubberBand(minX, minY, maxX - minX, maxY - minY);
      return;
    }
    this.render();
  }

  _renderWithRubberBand(x, y, w, h) {
    this.render();
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', x); rect.setAttribute('y', y);
    rect.setAttribute('width', w); rect.setAttribute('height', h);
    rect.setAttribute('fill', 'rgba(0,102,255,0.08)');
    rect.setAttribute('stroke', 'rgba(0,102,255,0.5)');
    rect.setAttribute('stroke-width', '1');
    rect.setAttribute('stroke-dasharray', '4,3');
    this.svg.appendChild(rect);
  }

  _selectMouseUp(x, y) {
    if (this._moving) {
      this._moving = false;
      this._moveStart = null;
      this._saveHistory();
    }
    this._selectStart = null;
    this.render();
  }

  // --- Erase tool ---

  _eraseAt(x, y, atomHit, bondHit) {
    if (atomHit) {
      this.molecule.removeAtom(atomHit.id);
      this._saveHistory();
      this.render();
    } else if (bondHit) {
      this.molecule.removeBond(bondHit.id);
      this._saveHistory();
      this.render();
    }
  }

  // --- Ring tool ---

  _placeRing(x, y, atomHit, bondHit) {
    const n = this.ringSize;
    const aromatic = this.aromaticRing;

    if (bondHit) {
      // Fuse ring to bond
      const a1 = this.molecule.atoms.get(bondHit.atom1Id);
      const a2 = this.molecule.atoms.get(bondHit.atom2Id);
      const midX = (a1.x + a2.x) / 2;
      const midY = (a1.y + a2.y) / 2;
      // Normal pointing inward
      const dx = a2.x - a1.x, dy = a2.y - a1.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      const bondLen = BOND_LENGTH;
      const r = bondLen / (2 * Math.sin(Math.PI / n));
      const h = Math.sqrt(r * r - (len / 2) ** 2);
      // Two possible centers, pick the one farther from existing structure
      const nx = -dy / len * h, ny = dx / len * h;
      const cx = midX + nx, cy = midY + ny;

      const existing = [...this.molecule.atoms.values()].filter(a => a.id !== a1.id && a.id !== a2.id);
      const avgExX = existing.reduce((s, a) => s + a.x, 0) / (existing.length || 1);
      const avgExY = existing.reduce((s, a) => s + a.y, 0) / (existing.length || 1);

      const d1 = dist(cx, cy, avgExX, avgExY);
      const d2 = dist(midX - nx, midY - ny, avgExX, avgExY);
      const fcx = d1 > d2 ? cx : midX - nx;
      const fcy = d1 > d2 ? cy : midY - ny;

      const angle1 = Math.atan2(a1.y - fcy, a1.x - fcx);
      const positions = ringPositions(fcx, fcy, n, bondLen, angle1);
      const newAtoms = [a1, a2];
      for (let i = 2; i < n; i++) {
        const pos = positions[i];
        const near = hitAtom(this.molecule, pos.x, pos.y);
        newAtoms.push(near && dist(near.x, near.y, pos.x, pos.y) < 10 ? near : this.molecule.addAtom(pos.x, pos.y, 'C'));
      }
      for (let i = 0; i < n; i++) {
        const order = aromatic && i % 2 === 0 ? 2 : 1;
        this.molecule.addBond(newAtoms[i].id, newAtoms[(i + 1) % n].id, order);
      }
    } else if (atomHit) {
      // Attach ring to atom
      const angle = defaultNextAngle(this.molecule, atomHit.id);
      const positions = ringPositions(
        atomHit.x + Math.cos(angle) * BOND_LENGTH,
        atomHit.y + Math.sin(angle) * BOND_LENGTH,
        n, BOND_LENGTH,
        angle + Math.PI + Math.PI / n
      );
      const ringAtoms = positions.map((pos, i) => {
        const near = hitAtom(this.molecule, pos.x, pos.y);
        return near && dist(near.x, near.y, pos.x, pos.y) < 10 ? near : this.molecule.addAtom(pos.x, pos.y, 'C');
      });
      this.molecule.addBond(atomHit.id, ringAtoms[0].id, 1);
      for (let i = 0; i < n; i++) {
        const order = aromatic && i % 2 === 1 ? 2 : 1;
        this.molecule.addBond(ringAtoms[i].id, ringAtoms[(i + 1) % n].id, order);
      }
    } else {
      // Place free ring
      const positions = ringPositions(x, y, n, BOND_LENGTH);
      const atoms = positions.map(pos => this.molecule.addAtom(pos.x, pos.y, 'C'));
      for (let i = 0; i < n; i++) {
        const order = aromatic && i % 2 === 0 ? 2 : 1;
        this.molecule.addBond(atoms[i].id, atoms[(i + 1) % n].id, order);
      }
    }

    this._saveHistory();
    this.render();
  }

  // --- Public API ---

  setTool(tool) { this.tool = tool; this.renderer.preview = null; this._dragFrom = null; this.render(); }
  setElement(el) { this.element = el; }
  setBondOrder(n) { this.bondOrder = n; }
  setRing(n, aromatic) { this.ringSize = n; this.aromaticRing = aromatic; }
  setTheme(t) { this.renderer.theme = t; this.render(); }

  exportSVG() {
    const clone = this.svg.cloneNode(true);
    // Remove preview group
    const previewG = clone.querySelector('#preview');
    if (previewG) previewG.remove();
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(clone);
  }

  exportSMILES() {
    return this.molecule.toSMILES();
  }
}
