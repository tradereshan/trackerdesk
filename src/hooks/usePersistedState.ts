import { Dispatch, SetStateAction, useEffect, useRef, useState } from 'react';
import {
  readStorageJson,
  readStorageString,
  writeStorageJson,
  writeStorageString,
} from '../utils/format';

export interface PersistedJsonOptions<T> {
  debounceMs?: number;
  deserialize?: (raw: unknown) => T;
  serialize?: (value: T) => unknown;
}

/**
 * Reusable React state backed by JSON in localStorage with optional debounced writes
 * and custom deserialize/serialize hooks for migrations and filtering.
 */
export function usePersistedJson<T>(
  key: string,
  defaultValue: T | (() => T),
  options?: PersistedJsonOptions<T>
): [T, Dispatch<SetStateAction<T>>] {
  const deserializeRef = useRef(options?.deserialize);
  deserializeRef.current = options?.deserialize;
  const serializeRef = useRef(options?.serialize);
  serializeRef.current = options?.serialize;
  const debounceMs = options?.debounceMs ?? 0;

  const [state, setState] = useState<T>(() => {
    const fallback =
      typeof defaultValue === 'function' ? (defaultValue as () => T)() : defaultValue;
    const raw = readStorageJson<unknown>(key, fallback);
    if (deserializeRef.current) {
      return deserializeRef.current(raw);
    }
    return raw as T;
  });

  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    const write = () => {
      const payload = serializeRef.current ? serializeRef.current(state) : state;
      writeStorageJson(key, payload);
    };
    if (debounceMs > 0) {
      const timer = window.setTimeout(write, debounceMs);
      return () => window.clearTimeout(timer);
    }
    write();
    return undefined;
  }, [key, state, debounceMs]);

  return [state, setState];
}

export interface PersistedStringOptions {
  validate?: (val: string) => string;
}

/**
 * Reusable string state backed by localStorage with optional value sanitization.
 */
export function usePersistedString(
  key: string,
  defaultValue: string,
  options?: PersistedStringOptions
): [string, Dispatch<SetStateAction<string>>] {
  const validateRef = useRef(options?.validate);
  validateRef.current = options?.validate;

  const [state, setState] = useState<string>(() => {
    const raw = readStorageString(key, defaultValue);
    return validateRef.current ? validateRef.current(raw) : raw;
  });

  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    writeStorageString(key, state);
  }, [key, state]);

  return [state, setState];
}
