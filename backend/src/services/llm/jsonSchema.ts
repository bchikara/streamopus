import type { JsonSchema } from './types';

/**
 * Checks a parsed value against the schema subset we send as structured
 * output. The API already constrains the output; this catches a truncated or
 * refused answer and anything a fake transport sends in checks.
 * Returns the first problem as a path and reason, or null when it fits.
 */
export function validateJson(value: unknown, schema: JsonSchema, path = '$'): string | null {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `${path} should be a string`;
      if (schema.enum && !schema.enum.includes(value)) return `${path} should be one of ${schema.enum.join(', ')}`;
      return null;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${path} should be a number`;
    case 'integer':
      return Number.isInteger(value) ? null : `${path} should be an integer`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} should be true or false`;
    case 'array':
      if (!Array.isArray(value)) return `${path} should be a list`;
      if (!schema.items) return null;
      for (let i = 0; i < value.length; i++) {
        const problem = validateJson(value[i], schema.items, `${path}[${i}]`);
        if (problem) return problem;
      }
      return null;
    case 'object':
      return validateObject(value, schema, path);
    default:
      return `${path} has an unknown schema type`;
  }
}

function validateObject(value: unknown, schema: JsonSchema, path: string): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} should be an object`;
  const record = value as Record<string, unknown>;
  const props = schema.properties ?? {};
  for (const key of schema.required ?? []) {
    if (!(key in record)) return `${path}.${key} is missing`;
  }
  for (const [key, child] of Object.entries(record)) {
    const sub = props[key];
    if (!sub) {
      if (schema.additionalProperties === false) return `${path}.${key} is not expected`;
      continue;
    }
    const problem = validateJson(child, sub, `${path}.${key}`);
    if (problem) return problem;
  }
  return null;
}

/** Shorthand for an object schema where every listed property is required. */
export function objectSchema(properties: Record<string, JsonSchema>, description?: string): JsonSchema {
  return { type: 'object', description, properties, required: Object.keys(properties), additionalProperties: false };
}

export const stringSchema = (description?: string): JsonSchema => ({ type: 'string', description });
export const stringList = (description?: string): JsonSchema => ({ type: 'array', description, items: { type: 'string' } });
