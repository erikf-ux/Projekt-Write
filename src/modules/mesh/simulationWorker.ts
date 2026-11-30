/**
 * The physics of the Mesh off the main thread (ADR 0029). The positions
 * are handed over, not copied.
 */
import { createDriver, type FromSimulation, type ToSimulation } from './simulationProtocol';

const driver = createDriver((message: FromSimulation) => {
  (self as unknown as Worker).postMessage(message, [message.x.buffer, message.y.buffer]);
});

self.onmessage = (event: MessageEvent<ToSimulation>) => {
  driver.handle(event.data);
};
