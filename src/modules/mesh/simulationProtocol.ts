/**
 * Messages between the Mesh and its physics (ADR 0029), the driver that
 * runs the physics in slices of a few milliseconds, and the client that
 * starts it in a web worker. Without workers (tests) the same driver runs
 * on the main thread.
 *
 * After each slice the positions go out; when the layout is settled they
 * go out once more and nothing runs any more, so an idle Mesh costs no CPU.
 */
import { Simulation, type SimulationInput } from './simulation';

export type ToSimulation =
  | { type: 'start'; generation: number; input: SimulationInput }
  /**
   * A drag begins: everything stops where it is, so only the dragged
   * nodes move (Phase 16, ADR 0033).
   */
  | { type: 'hold' }
  /** A node held by the pointer at a place. */
  | { type: 'drag'; index: number; x: number; y: number }
  /** The pointer let go; `pin` keeps the node where it is. */
  | { type: 'release'; index: number; pin: boolean }
  | { type: 'fix'; index: number; fixed: boolean }
  | { type: 'reheat'; alpha: number }
  | { type: 'stop' };

export interface FromSimulation {
  generation: number;
  x: Float32Array<ArrayBuffer>;
  y: Float32Array<ArrayBuffer>;
  alpha: number;
  settled: boolean;
}

/** Work per slice before the positions go out. */
export const SLICE_MS = 12;

export interface Driver {
  handle: (message: ToSimulation) => void;
  dispose: () => void;
}

/** Runs the physics on messages and sends positions to `emit`. */
export function createDriver(emit: (message: FromSimulation) => void): Driver {
  let simulation: Simulation | null = null;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const send = () => {
    if (simulation) {
      emit({
        generation,
        x: simulation.x.slice(),
        y: simulation.y.slice(),
        alpha: simulation.alpha,
        settled: simulation.settled,
      });
    }
  };
  const loop = () => {
    timer = null;
    if (!simulation) {
      return;
    }
    const started = performance.now();
    do {
      simulation.tick();
    } while (!simulation.settled && performance.now() - started < SLICE_MS);
    send();
    if (!simulation.settled) {
      timer = setTimeout(loop, 0);
    }
  };
  const wake = () => {
    if (timer === null && simulation && !simulation.settled) {
      timer = setTimeout(loop, 0);
    }
  };
  const stop = () => {
    simulation = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    handle: (message) => {
      if (message.type === 'start') {
        stop();
        generation = message.generation;
        simulation = new Simulation(message.input);
        if (simulation.settled) {
          send();
        }
        wake();
        return;
      }
      if (message.type === 'stop') {
        stop();
        return;
      }
      if (!simulation) {
        return;
      }
      switch (message.type) {
        case 'hold':
          // Nothing else moves while a node is dragged (ADR 0033): the
          // physics stops, the dragged nodes are placed by hand.
          simulation.alpha = 0;
          simulation.alphaTarget = 0;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          return;
        case 'drag':
          simulation.place(message.index, message.x, message.y, true);
          return;
        case 'release':
          simulation.setFixed(message.index, message.pin);
          simulation.alphaTarget = 0;
          return;
        case 'fix':
          simulation.setFixed(message.index, message.fixed);
          simulation.reheat(0.1);
          break;
        case 'reheat':
          simulation.reheat(message.alpha);
          break;
      }
      wake();
    },
    dispose: stop,
  };
}

export interface SimulationClient {
  post: (message: ToSimulation) => void;
  dispose: () => void;
}

/** Runs the physics in a worker, or here where there are no workers. */
export function simulationClient(onPositions: (message: FromSimulation) => void): SimulationClient {
  if (typeof Worker === 'undefined') {
    const driver = createDriver(onPositions);
    return { post: driver.handle, dispose: driver.dispose };
  }
  const worker = new Worker(new URL('./simulationWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<FromSimulation>) => {
    onPositions(event.data);
  };
  return {
    post: (message) => {
      worker.postMessage(message);
    },
    dispose: () => {
      worker.terminate();
    },
  };
}

export type { SimulationInput };
