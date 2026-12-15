import { describe, expect, it, vi } from 'vitest';

import EventManager from '@/utils/EventManager';

describe('EventManager', () => {
  describe('on', () => {
    it('calls every listener of the event with the payload, in the order they were added', () => {
      const manager = new EventManager();
      const calls: string[] = [];
      manager.on('report:created', (payload) => calls.push(`first ${payload.id}`));
      manager.on('report:created', (payload) => calls.push(`second ${payload.id}`));

      manager.emit('report:created', { id: 101 });

      expect(calls).toEqual(['first 101', 'second 101']);
    });

    it('does not call the listeners of the other events', () => {
      const manager = new EventManager();
      const onCreated = vi.fn();
      manager.on('report:created', onCreated);

      manager.emit('report:error', { message: 'Network down' });

      expect(onCreated).not.toHaveBeenCalled();
    });
  });

  describe('emit', () => {
    it('does nothing when the event has no listener', () => {
      const manager = new EventManager();

      expect(() => manager.emit('report:created', { id: 101 })).not.toThrow();
    });

    it('calls the listeners without payload when none is given', () => {
      const manager = new EventManager();
      const listener = vi.fn();
      manager.on('user:disconnect', listener);

      manager.emit('user:disconnect');

      expect(listener).toHaveBeenCalledWith(undefined);
    });

    it('still calls the next listeners when a listener removes itself', () => {
      const manager = new EventManager();
      const second = vi.fn();
      const first = () => manager.off('report:created', first);
      manager.on('report:created', first);
      manager.on('report:created', second);

      manager.emit('report:created', { id: 101 });

      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('off', () => {
    it('stops calling the listener removed and keeps the others', () => {
      const manager = new EventManager();
      const removed = vi.fn();
      const kept = vi.fn();
      manager.on('report:created', removed);
      manager.on('report:created', kept);

      manager.off('report:created', removed);
      manager.emit('report:created', { id: 101 });

      expect(removed).not.toHaveBeenCalled();
      expect(kept).toHaveBeenCalledWith({ id: 101 });
    });

    it('ignores a listener that was never added', () => {
      const manager = new EventManager();
      const listener = vi.fn();
      manager.on('report:created', listener);

      manager.off('report:created', vi.fn());
      manager.off('report:error', listener);
      manager.emit('report:created', { id: 101 });

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('lets a listener be added again after the last one was removed', () => {
      const manager = new EventManager();
      const listener = vi.fn();
      manager.on('report:created', listener);
      manager.off('report:created', listener);

      manager.on('report:created', listener);
      manager.emit('report:created', { id: 101 });

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe('once', () => {
    it('calls the listener for the first emit only', () => {
      const manager = new EventManager();
      const listener = vi.fn();
      manager.once('report:created', listener);

      manager.emit('report:created', { id: 101 });
      manager.emit('report:created', { id: 102 });

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith({ id: 101 });
    });

    it('keeps the other listeners of the event', () => {
      const manager = new EventManager();
      const always = vi.fn();
      manager.once('report:created', vi.fn());
      manager.on('report:created', always);

      manager.emit('report:created', { id: 101 });
      manager.emit('report:created', { id: 102 });

      expect(always).toHaveBeenCalledTimes(2);
    });
  });
});
