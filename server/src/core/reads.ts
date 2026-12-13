/**
 * Heavy reads, off the thread that serves pages.
 *
 * node:sqlite is synchronous, so a slow SELECT on the main thread is a frozen
 * site. These run on worker threads instead. Two of them, so one cold scan does
 * not queue every other page behind it. Writes stay on the main connection:
 * its busy wait is synchronous too.
 */
import { Worker } from 'node:worker_threads';

const SIZE = 2;

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };
type Reader = { worker: Worker; pending: Map<number, Pending> };

const readers: Reader[] = [];
let nextId = 0;

function start(): Reader {
  const reader: Reader = { worker: new Worker(new URL('./read-worker.ts', import.meta.url)), pending: new Map() };
  const fail = (error: Error) => {
    const at = readers.indexOf(reader);
    if (at >= 0) readers.splice(at, 1);
    for (const waiting of reader.pending.values()) waiting.reject(error);
    reader.pending.clear();
  };
  reader.worker.on('message', ({ id, value, error }) => {
    const waiting = reader.pending.get(id);
    if (!waiting) return;
    reader.pending.delete(id);
    // An idle reader must not keep a command-line run alive.
    if (!reader.pending.size) reader.worker.unref();
    if (error) waiting.reject(new Error(error));
    else waiting.resolve(value);
  });
  reader.worker.on('error', fail);
  reader.worker.on('exit', () => fail(new Error('The reader thread stopped')));
  readers.push(reader);
  return reader;
}

function ask<T>(kind: 'all' | 'get' | 'snapshot', sql = '', params: unknown[] = []): Promise<T> {
  let reader = readers.length < SIZE && readers.every((r) => r.pending.size) ? start() : readers[0];
  for (const other of readers) if (other.pending.size < reader.pending.size) reader = other;
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    reader.pending.set(id, { resolve, reject });
    reader.worker.ref();
    reader.worker.postMessage({ id, kind, sql, params });
  });
}

export const readAll = <T = any>(sql: string, ...params: unknown[]) => ask<T[]>('all', sql, params);
export const readGet = <T = any>(sql: string, ...params: unknown[]) => ask<T | undefined>('get', sql, params);
export const readSnapshot = <T>() => ask<T>('snapshot');
