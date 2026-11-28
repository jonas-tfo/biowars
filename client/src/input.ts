/** Keyboard + mouse state. Ability keys are edge-triggered and cleared after each send. */
export class Input {
  private keys = new Set<string>();
  mouseX = innerWidth / 2;
  mouseY = innerHeight / 2;
  mouseDown = false;
  edges = { dash: false, q: false, e: false, r: false, buy: false };
  enabled = false;
  /** 3D mode: clicking the game captures the mouse for looking around */
  wantsLock = false;
  locked = false;
  private lookDX = 0;
  private lookDY = 0;

  constructor(target: HTMLElement) {
    // Use physical key codes (e.code), not characters (e.key): Option/Shift/Caps and
    // keyboard layouts change e.key, which made keys get stuck in the pressed set.
    addEventListener('keydown', (e) => {
      if (!this.enabled || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.metaKey || e.ctrlKey) return; // browser shortcuts; macOS drops keyups while Cmd is held
      const k = e.code;
      if (!e.repeat) {
        if (k === 'Space') this.edges.dash = true;
        if (k === 'KeyQ') this.edges.q = true;
        if (k === 'KeyE') this.edges.e = true;
        if (k === 'KeyR') this.edges.r = true;
        if (k === 'KeyB') this.edges.buy = true;
      }
      this.keys.add(k);
      if (k === 'Space' || k.startsWith('Arrow')) e.preventDefault();
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.key === 'Meta') this.keys.clear();
    });
    const reset = () => {
      this.keys.clear();
      this.mouseDown = false;
    };
    addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    target.addEventListener('mousemove', (e) => {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
    });
    // 3D mouse look: relative movement while the pointer is locked
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === target;
      if (!this.locked) this.mouseDown = false;
    });
    target.addEventListener('mousedown', (e) => {
      if (this.wantsLock && !this.locked) {
        // first click only captures the mouse, it doesn't shoot
        target.requestPointerLock();
        return;
      }
      if (e.button === 0) this.mouseDown = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  move(): { mx: number; my: number } {
    const k = this.keys;
    const mx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const my = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
    const len = Math.hypot(mx, my) || 1;
    return { mx: mx / len, my: my / len };
  }

  takeLook(): { dx: number; dy: number } {
    const l = { dx: this.lookDX, dy: this.lookDY };
    this.lookDX = this.lookDY = 0;
    return l;
  }

  releaseLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  takeEdges() {
    const e = { ...this.edges };
    this.edges = { dash: false, q: false, e: false, r: false, buy: false };
    return e;
  }
}
