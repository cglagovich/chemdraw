// Valence table for common elements
const VALENCES = {
  H: 1, C: 4, N: 3, O: 2, F: 1, P: 3, S: 2, Cl: 1, Br: 1, I: 1,
  B: 3, Si: 4, Se: 2, Na: 1, K: 1, Li: 1, Ca: 2, Mg: 2,
  Fe: 3, Cu: 2, Zn: 2, Al: 3,
};

let _atomCounter = 1;
let _bondCounter = 1;

export function resetCounters() {
  _atomCounter = 1;
  _bondCounter = 1;
}

export class Atom {
  constructor(x, y, element = 'C') {
    this.id = _atomCounter++;
    this.x = x;
    this.y = y;
    this.element = element;
    this.charge = 0;
  }
}

export class Bond {
  constructor(atom1Id, atom2Id, order = 1) {
    this.id = _bondCounter++;
    this.atom1Id = atom1Id;
    this.atom2Id = atom2Id;
    this.order = order; // 1, 2, 3
    this.stereo = 'none'; // 'none', 'up', 'down'
  }
}

export class Molecule {
  constructor() {
    this.atoms = new Map();
    this.bonds = new Map();
  }

  addAtom(x, y, element = 'C') {
    const atom = new Atom(x, y, element);
    this.atoms.set(atom.id, atom);
    return atom;
  }

  addBond(atom1Id, atom2Id, order = 1) {
    // Return existing bond (and cycle its order) if already connected
    const existing = this.getBondBetween(atom1Id, atom2Id);
    if (existing) {
      existing.order = existing.order >= 3 ? 1 : existing.order + 1;
      return existing;
    }
    const bond = new Bond(atom1Id, atom2Id, order);
    this.bonds.set(bond.id, bond);
    return bond;
  }

  removeAtom(atomId) {
    this.atoms.delete(atomId);
    for (const [id, bond] of this.bonds) {
      if (bond.atom1Id === atomId || bond.atom2Id === atomId) {
        this.bonds.delete(id);
      }
    }
  }

  removeBond(bondId) {
    this.bonds.delete(bondId);
  }

  getAtomBonds(atomId) {
    const result = [];
    for (const bond of this.bonds.values()) {
      if (bond.atom1Id === atomId || bond.atom2Id === atomId) result.push(bond);
    }
    return result;
  }

  getBondBetween(a1Id, a2Id) {
    for (const bond of this.bonds.values()) {
      if ((bond.atom1Id === a1Id && bond.atom2Id === a2Id) ||
          (bond.atom1Id === a2Id && bond.atom2Id === a1Id)) return bond;
    }
    return null;
  }

  getImplicitH(atomId) {
    const atom = this.atoms.get(atomId);
    if (!atom) return 0;
    const valence = VALENCES[atom.element] ?? 0;
    const bonds = this.getAtomBonds(atomId);
    const used = bonds.reduce((s, b) => s + b.order, 0);
    return Math.max(0, valence - Math.round(used));
  }

  clone() {
    const m = new Molecule();
    for (const [id, atom] of this.atoms) {
      m.atoms.set(id, { ...atom });
    }
    for (const [id, bond] of this.bonds) {
      m.bonds.set(id, { ...bond });
    }
    return m;
  }

  serialize() {
    return JSON.stringify({
      atoms: [...this.atoms.entries()],
      bonds: [...this.bonds.entries()],
    });
  }

  static deserialize(json) {
    const data = JSON.parse(json);
    const m = new Molecule();
    for (const [id, atom] of data.atoms) m.atoms.set(Number(id), atom);
    for (const [id, bond] of data.bonds) m.bonds.set(Number(id), bond);
    return m;
  }

  // Export to SMILES (simplified — linear chain only, no stereo)
  toSMILES() {
    if (this.atoms.size === 0) return '';
    // Use a DFS traversal
    const visited = new Set();
    const parts = [];

    const dfs = (atomId, fromBondOrder) => {
      if (visited.has(atomId)) return;
      visited.add(atomId);
      const atom = this.atoms.get(atomId);
      const bonds = this.getAtomBonds(atomId);
      const children = bonds.filter(b => {
        const otherId = b.atom1Id === atomId ? b.atom2Id : b.atom1Id;
        return !visited.has(otherId);
      });

      let sym = atom.element === 'C' ? 'C' : atom.element;
      const h = this.getImplicitH(atomId);
      if (h > 0 && atom.element !== 'C') sym += 'H' + (h > 1 ? h : '');

      if (children.length === 0) {
        parts.push(sym);
      } else if (children.length === 1) {
        const bond = children[0];
        const otherId = bond.atom1Id === atomId ? bond.atom2Id : bond.atom1Id;
        const bondSym = bond.order === 2 ? '=' : bond.order === 3 ? '#' : '';
        parts.push(sym + bondSym);
        dfs(otherId, bond.order);
      } else {
        const [first, ...rest] = children;
        const firstOther = first.atom1Id === atomId ? first.atom2Id : first.atom1Id;
        const firstSym = first.order === 2 ? '=' : first.order === 3 ? '#' : '';
        parts.push(sym + firstSym);
        dfs(firstOther, first.order);
        for (const branch of rest) {
          const otherId = branch.atom1Id === atomId ? branch.atom2Id : branch.atom1Id;
          const branchSym = branch.order === 2 ? '=' : branch.order === 3 ? '#' : '';
          parts.push(`(${branchSym}`);
          dfs(otherId, branch.order);
          parts.push(')');
        }
      }
    };

    // Find connected components
    const allIds = [...this.atoms.keys()];
    for (const id of allIds) {
      if (!visited.has(id)) {
        dfs(id, 1);
        parts.push('.');
      }
    }
    return parts.join('').replace(/\.$/, '');
  }
}
