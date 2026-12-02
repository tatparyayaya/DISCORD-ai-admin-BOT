import { Type } from '@google/genai';

const TYPE_MAP = {
  OBJECT: Type.OBJECT,
  STRING: Type.STRING,
  INTEGER: Type.INTEGER,
  NUMBER: Type.NUMBER,
  BOOLEAN: Type.BOOLEAN,
  ARRAY: Type.ARRAY,
};

/**
 * Recursively maps JSON schema definitions to @google/genai Type enums.
 * @param {object} schema
 * @returns {object}
 */
function mapSchemaNode(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = { ...schema };

  if (typeof out.type === 'string' && TYPE_MAP[out.type.toUpperCase()]) {
    out.type = TYPE_MAP[out.type.toUpperCase()];
  }

  if (out.properties && typeof out.properties === 'object') {
    const mappedProps = {};
    for (const [key, val] of Object.entries(out.properties)) {
      mappedProps[key] = mapSchemaNode(val);
    }
    out.properties = mappedProps;
  }

  if (out.items) {
    out.items = mapSchemaNode(out.items);
  }

  return out;
}

/**
 * Converts all registered actions into Gemini FunctionDeclaration objects.
 * @param {import('../discord/actions/index.js').ActionRegistry} registry
 * @returns {Array<object>}
 */
export function buildGeminiToolDeclarations(registry) {
  return registry.list().map((action) => ({
    name: action.name,
    description: action.description,
    parameters: mapSchemaNode(
      action.parameters || { type: 'OBJECT', properties: {} }
    ),
  }));
}
