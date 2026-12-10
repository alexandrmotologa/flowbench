export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

export type AssertionOperator =
  | 'equals'
  | 'in'
  | 'gte'
  | 'lte'
  | 'contains'
  | 'notContains'
  | 'truthy'
  | 'regex';

export interface CaseAssertion {
  id: string;
  description: string;
  path: string;
  operator: AssertionOperator;
  expected: unknown;
}

export interface AssertionResult {
  id: string;
  description: string;
  passed: boolean;
  actual: unknown;
  expected: unknown;
}

/**
 * Lightweight deterministic JSON Schema subset validator supporting object properties,
 * required fields, primitive types, enums, and numeric bounds.
 */
export function validateJsonSchema(
  value: unknown,
  schema: Record<string, unknown> | undefined,
  path = '$',
): SchemaValidationResult {
  if (!schema) {
    return { valid: true, errors: [] };
  }

  const errors: string[] = [];
  const expectedType = schema.type as string | undefined;

  if (expectedType === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { valid: false, errors: [`${path}: expected object`] };
    }
    const obj = value as Record<string, unknown>;
    const required = Array.isArray(schema.required)
      ? (schema.required as string[])
      : [];

    for (const key of required) {
      if (obj[key] === undefined || obj[key] === null || obj[key] === '') {
        errors.push(`${path}.${key}: missing required field`);
      }
    }

    const properties = schema.properties as
      | Record<string, Record<string, unknown>>
      | undefined;
    if (properties) {
      for (const [key, propSchema] of Object.entries(properties)) {
        if (obj[key] !== undefined) {
          const nested = validateJsonSchema(obj[key], propSchema, `${path}.${key}`);
          errors.push(...nested.errors);
        }
      }
    }
  } else if (expectedType === 'array') {
    if (!Array.isArray(value)) {
      errors.push(`${path}: expected array`);
    }
  } else if (expectedType === 'string') {
    if (typeof value !== 'string') {
      errors.push(`${path}: expected string`);
    }
  } else if (expectedType === 'number' || expectedType === 'integer') {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      errors.push(`${path}: expected number`);
    } else {
      if (typeof schema.minimum === 'number' && value < schema.minimum) {
        errors.push(`${path}: value ${value} < minimum ${schema.minimum}`);
      }
      if (typeof schema.maximum === 'number' && value > schema.maximum) {
        errors.push(`${path}: value ${value} > maximum ${schema.maximum}`);
      }
    }
  } else if (expectedType === 'boolean') {
    if (typeof value !== 'boolean') {
      errors.push(`${path}: expected boolean`);
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(
      `${path}: value ${JSON.stringify(value)} not in enum [${schema.enum.join(', ')}]`,
    );
  }

  return { valid: errors.length === 0, errors };
}

export function getByPath(obj: unknown, path: string): unknown {
  if (!path) return obj;
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function evaluateAssertion(
  state: Record<string, unknown>,
  assertion: CaseAssertion,
): AssertionResult {
  const actual = getByPath(state, assertion.path);
  let passed = false;

  switch (assertion.operator) {
    case 'equals':
      passed = JSON.stringify(actual) === JSON.stringify(assertion.expected);
      break;
    case 'in':
      passed = Array.isArray(assertion.expected) && assertion.expected.includes(actual);
      break;
    case 'gte':
      passed =
        typeof actual === 'number' &&
        typeof assertion.expected === 'number' &&
        actual >= assertion.expected;
      break;
    case 'lte':
      passed =
        typeof actual === 'number' &&
        typeof assertion.expected === 'number' &&
        actual <= assertion.expected;
      break;
    case 'contains':
      if (typeof actual === 'string' && typeof assertion.expected === 'string') {
        passed = actual.toLowerCase().includes(assertion.expected.toLowerCase());
      } else if (Array.isArray(actual)) {
        passed = actual.includes(assertion.expected);
      }
      break;
    case 'notContains':
      if (typeof actual === 'string' && typeof assertion.expected === 'string') {
        passed = !actual.toLowerCase().includes(assertion.expected.toLowerCase());
      } else if (Array.isArray(actual)) {
        passed = !actual.includes(assertion.expected);
      } else {
        passed = true;
      }
      break;
    case 'truthy':
      passed = Boolean(actual);
      break;
    case 'regex':
      if (typeof actual === 'string' && typeof assertion.expected === 'string') {
        passed = new RegExp(assertion.expected, 'i').test(actual);
      }
      break;
  }

  return {
    id: assertion.id,
    description: assertion.description,
    passed,
    actual,
    expected: assertion.expected,
  };
}

export function evaluateAssertions(
  state: Record<string, unknown>,
  assertions: CaseAssertion[],
): { allPassed: boolean; results: AssertionResult[] } {
  const results = assertions.map((a) => evaluateAssertion(state, a));
  return {
    allPassed: results.every((r) => r.passed),
    results,
  };
}
